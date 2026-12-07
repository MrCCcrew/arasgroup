import { prisma } from "@/lib/db";
import { createJournalEntry, getCurrentFiscalYear, postJournalEntry } from "@/lib/accounting/journal-engine";
import { ensureActivityAccounts, retailCodesFor, resolveRetailActivity } from "@/lib/retail/activity";

type Kind = "PURCHASE" | "EXPENSE" | "SALE" | "DEPOSIT" | "STATEMENT";

export function paymentAccount(method: string, kind: Exclude<Kind, "STATEMENT">) {
  // A credit purchase creates a supplier payable, while a credit sale creates
  // a customer receivable. They must never use the same account.
  if (method === "CREDIT") return kind === "SALE" ? "1070" : "2030";
  // LINK = payment link: the money lands in the bank account.
  return method === "BANK" || method === "LINK" ? "1010" : method === "KNET" ? "1020" : "1000";
}
export async function postRetailEntry(p: { companyId: string; userId: string; date: Date; kind: Exclude<Kind, "STATEMENT">; amount: number; paymentMethod: string; refId: string; branchId?: string | null }) {
  // A branch with its own activity (e.g. a salon inside a trading company) books with that
  // activity's accounts and tags every line with the branch, so it has its own figures.
  const resolved = await resolveRetailActivity(p.companyId, p.branchId ?? null);
  if (!resolved) throw new Error("Branch does not belong to this company");
  if (resolved.branch) await prisma.$transaction((tx) => ensureActivityAccounts(tx, p.companyId, resolved.activity));
  const codes = retailCodesFor(resolved.activity); const payment = paymentAccount(p.paymentMethod, p.kind);
  const branchId = resolved.branch?.id;
  const accounts = await prisma.chartOfAccount.findMany({ where: { companyId: p.companyId, code: { in: [...new Set([codes.inventory, codes.revenue, payment, "5099", "1010", "1000"])] } }, select: { id: true, code: true } });
  const map = new Map(accounts.map((a) => [a.code, a.id]));
  const account = (code: string) => { const id = map.get(code); if (!id) throw new Error(`Required chart account ${code} is missing`); return id; };
  const lines = p.kind === "PURCHASE" ? [{ accountId: account(codes.inventory), debit: p.amount, credit: 0 }, { accountId: account(payment), debit: 0, credit: p.amount }]
    : p.kind === "EXPENSE" ? [{ accountId: account("5099"), debit: p.amount, credit: 0 }, { accountId: account(payment), debit: 0, credit: p.amount }]
    : p.kind === "DEPOSIT" ? [{ accountId: account("1010"), debit: p.amount, credit: 0 }, { accountId: account("1000"), debit: 0, credit: p.amount }]
    : [{ accountId: account(payment), debit: p.amount, credit: 0 }, { accountId: account(codes.revenue), debit: 0, credit: p.amount }];
  const branchLines = branchId ? lines.map((line) => ({ ...line, branchId })) : lines;
  const entry = await createJournalEntry({ companyId: p.companyId, fiscalYearId: await getCurrentFiscalYear(p.companyId), date: p.date, descriptionAr: `Retail ${p.kind}`, type: "GENERAL", refModule: "grocery", refId: p.refId, isAutomatic: true, lines: branchLines, createdById: p.userId });
  return postJournalEntry(entry.id, p.userId);
}

