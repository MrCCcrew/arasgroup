import { prisma } from "@/lib/db";

/**
 * حالة كل عملية KNET في كشف الحساب بالنسبة للي اتسجل قبل كده:
 * - NEW: أول مرة تتستورد.
 * - EXISTS: موجودة بالفعل كمبيعات (هتتخطى علشان منكررش).
 * - DELETED_BEFORE: اتستوردت قبل كده واتحذفت (بقصد أو بالغلط) — ممكن ترجع.
 */
export type StatementImportState = "NEW" | "EXISTS" | "DELETED_BEFORE";

export const KNET_STATEMENT_DESCRIPTION = "KNET statement revenue";

type RowLike = { transactionReference: string | null; transactionDate?: Date | string | null; amount: string | number };

const dayKey = (d: Date | string) => new Date(d).toISOString().slice(0, 10);
const amountKey = (a: string | number) => Number(a).toFixed(3);

export async function classifyStatementRows<T extends RowLike>(companyId: string, rows: T[]): Promise<Map<T, StatementImportState>> {
  const refs = [...new Set(rows.map((r) => r.transactionReference).filter((r): r is string => Boolean(r)))];
  const result = new Map<T, StatementImportState>();
  if (!refs.length) return result;

  const existing = new Set(
    (await prisma.grocerySaleInvoice.findMany({ where: { companyId, invoiceNumber: { in: refs } }, select: { invoiceNumber: true } })).map((s) => s.invoiceNumber),
  );

  // 1) الحذف اللي اتسجل بالمرجع (من التحديث ده وطالع)
  const deletedRefs = new Set<string>();
  const deletions = await prisma.auditLog.findMany({
    where: { companyId, action: "DELETE_GROCERY_DOCUMENT", resourceType: "SALE" },
    select: { oldValues: true },
  });
  for (const d of deletions) {
    const ref = (d.oldValues as { reference?: unknown } | null)?.reference;
    if (typeof ref === "string") deletedRefs.add(ref);
  }

  // 2) الحذف القديم (قبل ما نسجل المرجع): قيد إيراد KNET من الكشف اتعكس وعمليته مش موجودة — نطابقه بالتاريخ والمبلغ
  const reversed = await prisma.journalEntry.findMany({
    where: { companyId, refModule: "grocery", descriptionAr: KNET_STATEMENT_DESCRIPTION, isReversed: true, refId: { not: null } },
    select: { refId: true, date: true, totalDebit: true },
  });
  const stillThere = new Set(
    reversed.length
      ? (await prisma.grocerySaleInvoice.findMany({ where: { id: { in: reversed.map((r) => r.refId!) } }, select: { id: true } })).map((s) => s.id)
      : [],
  );
  const deletedByDayAmount = new Map<string, number>();
  for (const r of reversed) {
    if (stillThere.has(r.refId!)) continue;
    const key = `${dayKey(r.date)}|${amountKey(String(r.totalDebit))}`;
    deletedByDayAmount.set(key, (deletedByDayAmount.get(key) ?? 0) + 1);
  }

  for (const row of rows) {
    const ref = row.transactionReference;
    if (!ref) continue;
    if (existing.has(ref)) { result.set(row, "EXISTS"); continue; }
    if (deletedRefs.has(ref)) { result.set(row, "DELETED_BEFORE"); continue; }
    if (row.transactionDate) {
      const key = `${dayKey(row.transactionDate)}|${amountKey(row.amount)}`;
      const left = deletedByDayAmount.get(key) ?? 0;
      if (left > 0) { deletedByDayAmount.set(key, left - 1); result.set(row, "DELETED_BEFORE"); continue; }
    }
    result.set(row, "NEW");
  }
  return result;
}
