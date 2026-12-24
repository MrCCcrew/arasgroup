import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { createJournalEntry, postJournalEntry, reverseJournalEntry } from "@/lib/accounting/journal-engine";

/**
 * Edits and deletions of credit supplier invoices and their settlements.
 *
 * A posted journal is never changed in place: the corrected entry is posted first, then the old
 * one is reversed. If either step fails the record goes back to its previous values, so the
 * payable and the ledger always agree.
 */

// A supplier is paid from the cash box (CASH) or from the bank: by KNET card, by a payment
// link (LINK), or by transfer (BANK, older records).
export const SETTLEMENT_METHODS = ["CASH", "KNET", "LINK", "BANK"];
export function paymentCode(method: string) { return method === "CASH" ? "1000" : "1010"; }

/** An error whose message can be shown to the user as is. */
export class PayableError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

const fils = (value: unknown) => Math.round(Number(value) * 1000);
const day = (date: Date) => date.toISOString().slice(0, 10);
const CHANGED = "البيانات اتغيّرت أثناء العملية؛ حدّث الصفحة وحاول تاني";
const isDuplicate = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

/**
 * The record's journals that still count. A reversal carries the same reference as the entry it
 * cancels and is not automatic, so it must be left out. Records entered from the operations page
 * use the "grocery" module, the ones from the credit-invoices page "grocery-payable".
 */
function activeJournals(companyId: string, refId: string) {
  return prisma.journalEntry.findMany({
    where: { companyId, refId, refModule: { in: ["grocery", "grocery-payable"] }, status: "POSTED", isDeleted: false, isReversed: false, isAutomatic: true },
    include: { lines: { orderBy: { sortOrder: "asc" } }, fiscalYear: { select: { isLocked: true, year: true } } },
  });
}
type ActiveJournal = Awaited<ReturnType<typeof activeJournals>>[number];

function assertOpen(journals: ActiveJournal[]) {
  if (journals.some((journal) => journal.fiscalYear.isLocked)) throw new PayableError("الفترة المالية مغلقة؛ لا يمكن التعديل أو الحذف", 409);
}

/** The single journal to correct, with one debit and one credit line. */
async function journalToCorrect(companyId: string, refId: string) {
  const journals = await activeJournals(companyId, refId);
  assertOpen(journals);
  const [journal] = journals;
  if (journals.length !== 1 || journal.lines.length !== 2) throw new PayableError("القيد المحاسبي لهذه العملية غير موجود أو اتعدل يدوياً؛ راجع المحاسبة قبل تغيير القيمة أو التاريخ", 409);
  return journal;
}

/** Posts the corrected entry on the same accounts (or another payment account), then reverses the old one. */
async function correctJournal(journal: ActiveJournal, userId: string, change: { date: Date; amount: number; creditAccountId?: string }) {
  let fiscalYearId = journal.fiscalYearId;
  const year = change.date.getUTCFullYear();
  if (year !== journal.date.getUTCFullYear()) {
    fiscalYearId = (await prisma.fiscalYear.findFirst({ where: { companyId: journal.companyId, year }, select: { id: true } }))?.id ?? fiscalYearId;
  }
  const entry = await createJournalEntry({
    companyId: journal.companyId, fiscalYearId, date: change.date, descriptionAr: journal.descriptionAr, descriptionEn: journal.descriptionEn ?? undefined,
    type: journal.type, refModule: journal.refModule ?? undefined, refId: journal.refId ?? undefined, isAutomatic: true, createdById: userId,
    lines: journal.lines.map((line) => {
      const isDebit = Number(line.debit) > 0;
      return { accountId: isDebit ? line.accountId : change.creditAccountId ?? line.accountId, debit: isDebit ? change.amount : 0, credit: isDebit ? 0 : change.amount, branchId: line.branchId ?? undefined };
    }),
  });
  await postJournalEntry(entry.id, userId);
  try { await reverseJournalEntry(journal.id, userId); }
  catch (error) { await reverseJournalEntry(entry.id, userId); throw error; }
}

async function reverseAll(journals: ActiveJournal[], userId: string) {
  for (const journal of journals) await reverseJournalEntry(journal.id, userId);
}

function audit(companyId: string, userId: string, action: string, resourceType: string, resourceId: string, oldValues: object, newValues?: object) {
  return prisma.auditLog.create({ data: { companyId, userId, action, module: "grocery", resourceId, resourceType, oldValues, newValues } });
}

async function findInvoice(companyId: string, id: string) {
  const invoice = await prisma.groceryPurchaseInvoice.findFirst({ where: { id, companyId, paymentMethod: "CREDIT" }, include: { settlements: { select: { amount: true } } } });
  if (!invoice) throw new PayableError("الفاتورة الآجلة غير موجودة", 404);
  return invoice;
}
type InvoiceValues = { supplierName: string | null; invoiceNumber: string; date: Date; amount: unknown; outstandingAmount: unknown; notes: string | null; fileUrl: string | null };
const invoiceSnapshot = (i: InvoiceValues) => ({ supplierName: i.supplierName, invoiceNumber: i.invoiceNumber, date: day(i.date), amount: Number(i.amount), outstandingAmount: Number(i.outstandingAmount), notes: i.notes, fileUrl: i.fileUrl });

export async function updatePayableInvoice(companyId: string, userId: string, id: string, input: { supplierName: string | null; invoiceNumber: string; date: Date; amount: number; notes: string | null; fileUrl?: string }) {
  const before = await findInvoice(companyId, id);
  const amountChanged = fils(input.amount) !== fils(before.amount);
  const paid = before.settlements.reduce((sum, s) => sum + fils(s.amount), 0);
  if (amountChanged && fils(input.amount) < paid) throw new PayableError(`القيمة الجديدة أقل من المسدد على الفاتورة (${(paid / 1000).toFixed(3)})`);
  const journal = amountChanged || day(input.date) !== day(before.date) ? await journalToCorrect(companyId, id) : null;

  const values = {
    supplierName: input.supplierName, invoiceNumber: input.invoiceNumber, date: input.date, amount: input.amount, notes: input.notes, fileUrl: input.fileUrl ?? before.fileUrl,
    outstandingAmount: amountChanged ? (fils(input.amount) - paid) / 1000 : before.outstandingAmount,
  };
  try {
    // Matching the old figures stops the edit if a settlement or another edit got in first.
    const { count } = await prisma.groceryPurchaseInvoice.updateMany({ where: { id, companyId, amount: before.amount, outstandingAmount: before.outstandingAmount, date: before.date }, data: values });
    if (!count) throw new PayableError(CHANGED, 409);
  } catch (error) {
    if (isDuplicate(error)) throw new PayableError("رقم الفاتورة مستخدم في فاتورة تانية لنفس الشركة", 409);
    throw error;
  }
  if (journal) {
    try { await correctJournal(journal, userId, { date: input.date, amount: input.amount }); }
    catch (error) {
      const { supplierName, invoiceNumber, date, amount, outstandingAmount, notes, fileUrl } = before;
      await prisma.groceryPurchaseInvoice.update({ where: { id }, data: { supplierName, invoiceNumber, date, amount, outstandingAmount, notes, fileUrl } });
      throw error;
    }
  }
  await audit(companyId, userId, "UPDATE_CREDIT_INVOICE", "CREDIT_INVOICE", id, invoiceSnapshot(before), invoiceSnapshot(values));
}

/**
 * Reverses a credit invoice's journals so it can be booked again as a paid purchase (the caller
 * saves the record and posts the new entry).
 */
export async function releasePayableInvoice(companyId: string, userId: string, id: string) {
  const invoice = await findInvoice(companyId, id);
  if (invoice.settlements.length) throw new PayableError("الفاتورة عليها سداد؛ احذف السداد الأول قبل تغيير طريقة الدفع", 409);
  if (invoice.isOpeningInventoryInvoice) throw new PayableError("فاتورة أول المدة لازم تفضل آجلة", 409);
  const journals = await activeJournals(companyId, id);
  assertOpen(journals);
  await reverseAll(journals, userId);
}

export async function deletePayableInvoice(companyId: string, userId: string, id: string) {
  const { settlements, ...before } = await findInvoice(companyId, id);
  if (settlements.length) throw new PayableError("الفاتورة عليها سداد؛ احذف السداد الأول وبعدين احذف الفاتورة", 409);
  const journals = await activeJournals(companyId, id);
  assertOpen(journals);
  const { count } = await prisma.groceryPurchaseInvoice.deleteMany({ where: { id, companyId, amount: before.amount, outstandingAmount: before.outstandingAmount, settlements: { none: {} } } });
  if (!count) throw new PayableError(CHANGED, 409);
  try { await reverseAll(journals, userId); }
  catch (error) { await prisma.groceryPurchaseInvoice.create({ data: before }); throw error; }
  await audit(companyId, userId, "DELETE_CREDIT_INVOICE", "CREDIT_INVOICE", id, { ...invoiceSnapshot(before), isOpeningInventoryInvoice: before.isOpeningInventoryInvoice });
}

async function findSettlement(companyId: string, id: string) {
  const settlement = await prisma.groceryPurchaseSettlement.findFirst({ where: { id, companyId } });
  if (!settlement) throw new PayableError("السداد غير موجود", 404);
  return settlement;
}
type SettlementValues = { date: Date; amount: unknown; paymentMethod: string; notes: string | null; fileUrl: string | null };
const settlementSnapshot = (purchaseInvoiceId: string, s: SettlementValues) => ({ purchaseInvoiceId, date: day(s.date), amount: Number(s.amount), paymentMethod: s.paymentMethod, notes: s.notes, fileUrl: s.fileUrl });

export async function updatePayableSettlement(companyId: string, userId: string, id: string, input: { date: Date; amount: number; paymentMethod: string; notes: string | null; fileUrl?: string }) {
  const before = await findSettlement(companyId, id);
  const invoiceId = before.purchaseInvoiceId;
  const difference = (fils(input.amount) - fils(before.amount)) / 1000;
  const accountChanged = paymentCode(input.paymentMethod) !== paymentCode(before.paymentMethod);
  const journal = difference !== 0 || accountChanged || day(input.date) !== day(before.date) ? await journalToCorrect(companyId, id) : null;
  let creditAccountId: string | undefined;
  if (accountChanged) {
    creditAccountId = (await prisma.chartOfAccount.findFirst({ where: { companyId, code: paymentCode(input.paymentMethod) }, select: { id: true } }))?.id;
    if (!creditAccountId) throw new PayableError("حساب النقدية أو البنك غير موجود في شجرة الحسابات", 409);
  }

  const values = { date: input.date, amount: input.amount, paymentMethod: input.paymentMethod, notes: input.notes, fileUrl: input.fileUrl ?? before.fileUrl };
  await prisma.$transaction(async (tx) => {
    const invoice = await tx.groceryPurchaseInvoice.updateMany({ where: { id: invoiceId, companyId, ...(difference > 0 ? { outstandingAmount: { gte: difference } } : {}) }, data: { outstandingAmount: { decrement: difference } } });
    if (!invoice.count) throw new PayableError("مبلغ السداد أكبر من المتبقي على الفاتورة");
    const settlement = await tx.groceryPurchaseSettlement.updateMany({ where: { id, amount: before.amount, date: before.date, paymentMethod: before.paymentMethod }, data: values });
    if (!settlement.count) throw new PayableError(CHANGED, 409);
  });
  if (journal) {
    try { await correctJournal(journal, userId, { date: input.date, amount: input.amount, creditAccountId }); }
    catch (error) {
      const { date, amount, paymentMethod, notes, fileUrl } = before;
      await prisma.$transaction([
        prisma.groceryPurchaseSettlement.update({ where: { id }, data: { date, amount, paymentMethod, notes, fileUrl } }),
        prisma.groceryPurchaseInvoice.update({ where: { id: invoiceId }, data: { outstandingAmount: { increment: difference } } }),
      ]);
      throw error;
    }
  }
  await audit(companyId, userId, "UPDATE_CREDIT_SETTLEMENT", "CREDIT_SETTLEMENT", id, settlementSnapshot(invoiceId, before), settlementSnapshot(invoiceId, values));
}

export async function deletePayableSettlement(companyId: string, userId: string, id: string) {
  const before = await findSettlement(companyId, id);
  const invoiceId = before.purchaseInvoiceId;
  const journals = await activeJournals(companyId, id);
  assertOpen(journals);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.groceryPurchaseSettlement.deleteMany({ where: { id, amount: before.amount } });
    if (!count) throw new PayableError(CHANGED, 409);
    await tx.groceryPurchaseInvoice.update({ where: { id: invoiceId }, data: { outstandingAmount: { increment: before.amount } } });
  });
  try { await reverseAll(journals, userId); }
  catch (error) {
    await prisma.$transaction([
      prisma.groceryPurchaseSettlement.create({ data: before }),
      prisma.groceryPurchaseInvoice.update({ where: { id: invoiceId }, data: { outstandingAmount: { decrement: before.amount } } }),
    ]);
    throw error;
  }
  await audit(companyId, userId, "DELETE_CREDIT_SETTLEMENT", "CREDIT_SETTLEMENT", id, settlementSnapshot(invoiceId, before));
}
