/**
 * Local-copy test of per-branch retail booking (no file uploads needed).
 *   npx tsx scripts/test-branch-posting.ts
 * Books every operation kind on one branch of every activity in Al Wadi Al Fiddi (and on a
 * company-level retail company), checks each journal entry, then deletes everything it created.
 * Refuses to run unless the database name contains "prodcopy".
 */
import { PrismaClient } from "@prisma/client";
import { postRetailEntry } from "../lib/retail/posting";
import { retailCodesFor } from "../lib/retail/activity";

const prisma = new PrismaClient();
const TAG = "TEST-BRANCH-POSTING";
type Kind = "SALE" | "PURCHASE" | "EXPENSE" | "DEPOSIT";
const CASES: { kind: Kind; method: string }[] = [
  { kind: "SALE", method: "CASH" }, { kind: "SALE", method: "KNET" }, { kind: "SALE", method: "CREDIT" },
  { kind: "PURCHASE", method: "CASH" }, { kind: "PURCHASE", method: "CREDIT" },
  { kind: "EXPENSE", method: "CASH" }, { kind: "DEPOSIT", method: "BANK" },
];
const pay = (m: string, k: Kind) => (m === "CREDIT" ? (k === "SALE" ? "1070" : "2030") : m === "BANK" ? "1010" : m === "KNET" ? "1020" : "1000");

function expected(kind: Kind, method: string, activity: string) {
  const c = retailCodesFor(activity);
  if (kind === "SALE") return { debit: pay(method, kind), credit: c.revenue };
  if (kind === "PURCHASE") return { debit: c.inventory, credit: pay(method, kind) };
  if (kind === "EXPENSE") return { debit: "5099", credit: pay(method, kind) };
  return { debit: "1010", credit: "1000" };
}

async function createRecord(companyId: string, branchId: string | null, kind: Kind, method: string, userId: string, i: number) {
  const base = { companyId, branchId, date: new Date(), amount: 10 + i, paymentMethod: method, notes: TAG, createdById: userId };
  const ref = `${TAG}-${kind}-${method}-${branchId ?? "co"}-${i}`;
  if (kind === "SALE") return prisma.grocerySaleInvoice.create({ data: { ...base, invoiceNumber: ref, inventoryCost: 0 } });
  if (kind === "PURCHASE") return prisma.groceryPurchaseInvoice.create({ data: { ...base, invoiceNumber: ref } });
  if (kind === "EXPENSE") return prisma.groceryOperatingExpense.create({ data: { ...base, reference: ref } });
  return prisma.groceryDepositReceipt.create({ data: { ...base, notes: TAG } });
}

async function main() {
  const db = (process.env.DATABASE_URL ?? "").split("/").pop()?.split("?")[0] ?? "";
  if (!db.includes("prodcopy")) throw new Error(`Safety stop: database "${db}" is not the local production copy`);
  const user = await prisma.user.findFirstOrThrow({ where: { isSuperAdmin: true }, select: { id: true } });

  const targets: { label: string; companyId: string; branchId: string | null; activity: string }[] = [];
  const wadiBranches = await prisma.branch.findMany({ where: { companyId: "co-silver-valley", isActive: true, activityType: { not: null } }, select: { id: true, nameAr: true, activityType: true } });
  const seen = new Set<string>();
  for (const b of wadiBranches) if (!seen.has(b.activityType!)) { seen.add(b.activityType!); targets.push({ label: `الوادي الفضي / ${b.nameAr}`, companyId: "co-silver-valley", branchId: b.id, activity: b.activityType! }); }
  const fair = await prisma.company.findFirst({ where: { type: "CLOTHING_RETAIL", isActive: true, nameAr: { contains: "فير ليدي" } }, select: { id: true, nameAr: true } });
  if (fair) {
    targets.push({ label: `${fair.nameAr} (مستوى الشركة)`, companyId: fair.id, branchId: null, activity: "CLOTHING_RETAIL" });
    const fb = await prisma.branch.findFirst({ where: { companyId: fair.id }, select: { id: true, nameAr: true } });
    if (fb) targets.push({ label: `${fair.nameAr} / فرع`, companyId: fair.id, branchId: fb.id, activity: "CLOTHING_RETAIL" });
  }

  const created: { kind: Kind; id: string }[] = [];
  let pass = 0, fail = 0, i = 0;
  try {
    for (const t of targets) {
      const errors: string[] = [];
      for (const c of CASES) {
        i++;
        const rec = await createRecord(t.companyId, t.branchId, c.kind, c.method, user.id, i);
        created.push({ kind: c.kind, id: rec.id });
        try {
          await postRetailEntry({ companyId: t.companyId, userId: user.id, date: rec.date, kind: c.kind, amount: Number(rec.amount), paymentMethod: c.method, refId: rec.id, branchId: t.branchId });
          const je = await prisma.journalEntry.findFirst({ where: { refModule: "grocery", refId: rec.id }, include: { lines: { include: { account: { select: { code: true } } } } } });
          const exp = expected(c.kind, c.method, t.activity);
          const debit = je?.lines.find((l) => Number(l.debit) > 0); const credit = je?.lines.find((l) => Number(l.credit) > 0);
          const problems = [
            !je && "no entry", je && je.status !== "POSTED" && `status ${je.status}`,
            debit?.account.code !== exp.debit && `debit ${debit?.account.code}≠${exp.debit}`,
            credit?.account.code !== exp.credit && `credit ${credit?.account.code}≠${exp.credit}`,
            je && Number(je.totalDebit) !== Number(je.totalCredit) && "not balanced",
            je && je.lines.some((l) => (l.branchId ?? null) !== t.branchId) && "branch tag wrong",
          ].filter(Boolean);
          if (problems.length) { fail++; errors.push(`${c.kind}/${c.method}: ${problems.join(", ")}`); } else pass++;
        } catch (e) { fail++; errors.push(`${c.kind}/${c.method}: ${e instanceof Error ? e.message : e}`); }
      }
      console.log(`${errors.length ? "✗" : "✓"} ${t.label} [${t.activity}]${errors.length ? "\n    " + errors.join("\n    ") : ""}`);
    }
  } finally {
    const ids = created.map((c) => c.id);
    await prisma.journalEntry.deleteMany({ where: { refModule: "grocery", refId: { in: ids } } });
    await prisma.grocerySaleInvoice.deleteMany({ where: { id: { in: ids } } });
    await prisma.groceryPurchaseInvoice.deleteMany({ where: { id: { in: ids } } });
    await prisma.groceryOperatingExpense.deleteMany({ where: { id: { in: ids } } });
    await prisma.groceryDepositReceipt.deleteMany({ where: { id: { in: ids } } });
    console.log(`\ncleaned up ${ids.length} test records and their entries`);
  }
  console.log(`RESULT: ${pass} passed, ${fail} failed`);
  if (fail) process.exitCode = 1;
}
main().catch((e) => { console.error("FAILED:", e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
