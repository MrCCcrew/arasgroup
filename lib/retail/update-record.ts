import { z } from "zod";
import { prisma } from "@/lib/db";
import { reverseJournalEntry } from "@/lib/accounting/journal-engine";
import { postRetailEntry } from "@/lib/retail/posting";
import { releasePayableInvoice, updatePayableInvoice } from "@/lib/retail/payable-changes";

export type RetailKind = "PURCHASE" | "EXPENSE" | "SALE" | "DEPOSIT";

export const retailUpdateSchema = z.object({
  id: z.string().min(1), kind: z.enum(["PURCHASE", "EXPENSE", "SALE", "DEPOSIT"]), date: z.coerce.date(),
  reference: z.string().trim().min(1).max(191), amount: z.coerce.number().positive(),
  paymentMethod: z.enum(["CASH", "KNET", "BANK", "CREDIT", "LINK"]), notes: z.string().trim().max(1000).nullable().optional(),
});
export type RetailUpdate = z.infer<typeof retailUpdateSchema>;

export async function retailRecord(kind: RetailKind, id: string) {
  if (kind === "PURCHASE") return prisma.groceryPurchaseInvoice.findUnique({ where: { id } });
  if (kind === "EXPENSE") return prisma.groceryOperatingExpense.findUnique({ where: { id } });
  if (kind === "SALE") return prisma.grocerySaleInvoice.findUnique({ where: { id } });
  return prisma.groceryDepositReceipt.findUnique({ where: { id } });
}

/** The record's posted journal. Its earlier reversals share the same reference but are not automatic. */
export function activeRetailJournal(companyId: string, refId: string) {
  return prisma.journalEntry.findFirst({ where: { companyId, refModule: "grocery", refId, status: "POSTED", isDeleted: false, isReversed: false, isAutomatic: true }, select: { id: true } });
}

/** Kuwait calendar day (YYYY-MM-DD) of a moment. */
export const kuwaitDay = (d: Date) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);

export function retailUpdateError(data: RetailUpdate): string | null {
  if (data.paymentMethod === "LINK" && data.kind !== "SALE") return "Link is only available for sales";
  if ((data.kind === "EXPENSE" || data.kind === "DEPOSIT") && data.paymentMethod === "CREDIT") return "Credit is only available for purchases and sales";
  return null;
}

/**
 * Changes a retail record: reverses its posted journal, saves the new values and posts again.
 * The caller has checked the record belongs to the company and who may change it.
 */
export async function updateRetailRecord(companyId: string, userId: string, data: RetailUpdate, record: NonNullable<Awaited<ReturnType<typeof retailRecord>>>) {
  const financialRecord = record as { date: Date; amount?: unknown; paymentMethod?: string; branchId?: string | null };
  const prior = { date: financialRecord.date, amount: Number(financialRecord.amount ?? 0), paymentMethod: financialRecord.paymentMethod ?? (data.kind === "DEPOSIT" ? "BANK" : "CASH") };
  const isCreditInvoice = data.kind === "PURCHASE" && prior.paymentMethod === "CREDIT";
  // A credit invoice has an outstanding balance, settlements and its own journals.
  if (isCreditInvoice && data.paymentMethod === "CREDIT") {
    const { supplierName } = record as { supplierName: string | null };
    await updatePayableInvoice(companyId, userId, data.id, { supplierName, invoiceNumber: data.reference, date: data.date, amount: data.amount, notes: data.notes || null });
    return prisma.groceryPurchaseInvoice.findUnique({ where: { id: data.id } });
  }
  if (isCreditInvoice) await releasePayableInvoice(companyId, userId, data.id);
  else {
    const journal = await activeRetailJournal(companyId, data.id);
    if (journal) await reverseJournalEntry(journal.id, userId);
  }
  let updated;
  if (data.kind === "PURCHASE") updated = await prisma.groceryPurchaseInvoice.update({ where: { id: data.id }, data: { invoiceNumber: data.reference, date: data.date, amount: data.amount, paymentMethod: data.paymentMethod, notes: data.notes || null, outstandingAmount: data.paymentMethod === "CREDIT" ? data.amount : 0 } });
  else if (data.kind === "EXPENSE") updated = await prisma.groceryOperatingExpense.update({ where: { id: data.id }, data: { reference: data.reference, date: data.date, amount: data.amount, paymentMethod: data.paymentMethod, notes: data.notes || null } });
  else if (data.kind === "SALE") updated = await prisma.grocerySaleInvoice.update({ where: { id: data.id }, data: { invoiceNumber: data.reference, date: data.date, amount: data.amount, paymentMethod: data.paymentMethod, notes: data.notes || null } });
  else updated = await prisma.groceryDepositReceipt.update({ where: { id: data.id }, data: { date: data.date, amount: data.amount, paymentMethod: data.paymentMethod, notes: data.reference } });
  await postRetailEntry({ companyId, userId, date: data.date, kind: data.kind, amount: data.amount, paymentMethod: data.paymentMethod, refId: data.id, branchId: financialRecord.branchId ?? null });
  await prisma.auditLog.create({ data: { userId, companyId, action: "UPDATE_GROCERY_DOCUMENT", module: "grocery", resourceId: data.id, resourceType: data.kind, oldValues: prior, newValues: data } });
  return updated;
}
