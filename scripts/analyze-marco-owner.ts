/**
 * Read-only: what the owner-managed company "صالون ماركو سيزر" holds, so its move into the new
 * barber-salon company can be mapped correctly.   npx tsx scripts/analyze-marco-owner.ts
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const old = await prisma.company.findFirstOrThrow({ where: { nameAr: "صالون ماركو سيزر", type: "OWNER_MANAGED" }, select: { id: true, nameAr: true } });
  const target = await prisma.company.findFirst({ where: { type: "BARBER_SALON", nameAr: { startsWith: "صالون ماركو سيزر" } }, select: { id: true, nameAr: true, parentCompanyId: true } });
  console.log(`From: ${old.nameAr} (${old.id})\nTo:   ${target?.nameAr ?? "NOT FOUND"} (${target?.id ?? "-"})\n`);

  const kindOf = (text: string | null | undefined) => (text ?? "").split(" — ")[0].trim().slice(0, 20) || "(من كشف حساب)";
  const revenues = await prisma.ownerManagedRevenue.findMany({ where: { companyId: old.id }, include: { import: { select: { fileName: true, confirmedAt: true, cancelledAt: true } } }, orderBy: { transactionDate: "asc" } });
  const revGroups = new Map<string, { n: number; sum: number; from?: Date | null; to?: Date | null }>();
  for (const r of revenues) {
    const manual = r.transactionReference?.startsWith("RCV-");
    const key = `${r.status} | ${manual ? kindOf(r.description) : "كشف KNET"}${r.voidedAt ? " | ملغي" : ""}${r.import.cancelledAt ? " | استيراد ملغي" : ""}`;
    const g = revGroups.get(key) ?? { n: 0, sum: 0, from: null, to: null };
    g.n++; g.sum += Number(r.amount);
    const d = r.transactionDate ?? r.postingDate;
    if (d && (!g.from || d < g.from)) g.from = d; if (d && (!g.to || d > g.to)) g.to = d;
    revGroups.set(key, g);
  }
  console.log("REVENUES (status | kind):");
  for (const [k, g] of revGroups) console.log(`  ${k}: ${g.n} rows, ${g.sum.toFixed(3)} KWD, ${g.from?.toISOString().slice(0, 10)} → ${g.to?.toISOString().slice(0, 10)}`);

  const expenses = await prisma.ownerManagedExpense.findMany({ where: { companyId: old.id }, orderBy: { invoiceDate: "asc" } });
  const expGroups = new Map<string, { n: number; sum: number; withFile: number }>();
  for (const e of expenses) {
    const manual = (e.notes ?? "").includes("PAY-");
    const key = `${e.deletedAt ? "محذوف" : "قائم"} | ${manual ? kindOf(e.notes) : "فاتورة مرفوعة من الشريك"}`;
    const g = expGroups.get(key) ?? { n: 0, sum: 0, withFile: 0 };
    g.n++; g.sum += Number(e.amount); if (e.imageUrl) g.withFile++;
    expGroups.set(key, g);
  }
  console.log("\nEXPENSES (state | kind):");
  for (const [k, g] of expGroups) console.log(`  ${k}: ${g.n} rows, ${g.sum.toFixed(3)} KWD, ${g.withFile} with image`);

  const imports = await prisma.ownerManagedStatementImport.count({ where: { companyId: old.id, NOT: { fileName: { in: ["إيراد يدوي", "سند قبض"] } } } });
  const partners = await prisma.ownerManagedPartner.findMany({ where: { companyId: old.id }, select: { name: true, isActive: true, user: { select: { accountType: true, isActive: true } } } });
  const [journals, attachments, employees, licenses] = await Promise.all([
    prisma.journalEntry.count({ where: { companyId: old.id } }), prisma.attachment.count({ where: { companyId: old.id } }),
    prisma.employee.count({ where: { companyId: old.id, isDeleted: false } }), prisma.license.count({ where: { companyId: old.id } }),
  ]);
  console.log(`\nstatement files: ${imports} | partners: ${partners.map((p) => `${p.name} (${p.user.accountType}, ${p.isActive ? "active" : "inactive"})`).join(", ")}`);
  console.log(`journals: ${journals} | attachments: ${attachments} | employees: ${employees} | licenses: ${licenses}`);
  if (target) {
    const [tSales, tLic, tEmp] = await Promise.all([prisma.grocerySaleInvoice.count({ where: { companyId: target.id } }), prisma.license.findMany({ where: { companyId: target.id }, select: { licenseNumber: true, status: true } }), prisma.employee.count({ where: { companyId: target.id, isDeleted: false } })]);
    console.log(`\nnew company now: sales ${tSales}, employees ${tEmp}, licenses ${tLic.map((l) => `${l.licenseNumber} ${l.status}`).join(", ") || "none"}`);
  }
}
main().catch((e) => { console.error("FAILED:", e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
