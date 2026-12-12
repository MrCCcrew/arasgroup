/**
 * After the companies were split, employees kept their investor ("المسئول") but now sit in
 * companies that investor is not linked to, so the investor is missing from that company's
 * list and saving the employee was refused. This links each investor to every company where
 * its active employees now work. Adds links only; removes nothing.
 *
 *   npx tsx scripts/link-investors-to-companies.ts            -> dry run
 *   RESTRUCTURE_CONFIRM=<db> npx tsx scripts/link-investors-to-companies.ts --apply
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");

async function main() {
  const db = (process.env.DATABASE_URL ?? "").split("/").pop()?.split("?")[0] ?? "";
  console.log(`# ربط المسئولين بالشركات اللي موظفينهم فيها — ${APPLY ? "تنفيذ" : "تجربة (من غير أي تعديل)"} — قاعدة ${db}`);
  if (APPLY && process.env.RESTRUCTURE_CONFIRM !== db) throw new Error(`Safety stop: set RESTRUCTURE_CONFIRM=${db} to apply on this database`);

  const employees = await prisma.employee.findMany({
    where: { isDeleted: false, investorId: { not: null } },
    select: { investorId: true, companyId: true, isActive: true },
  });
  const investors = await prisma.investor.findMany({
    where: { id: { in: [...new Set(employees.map((e) => e.investorId!))] } },
    select: { id: true, nameAr: true, companies: { select: { id: true } } },
  });
  const companies = new Map((await prisma.company.findMany({ select: { id: true, nameAr: true } })).map((c) => [c.id, c.nameAr]));

  let links = 0;
  for (const inv of investors) {
    const linked = new Set(inv.companies.map((c) => c.id));
    const counts = new Map<string, number>();
    for (const e of employees) if (e.investorId === inv.id && !linked.has(e.companyId)) counts.set(e.companyId, (counts.get(e.companyId) ?? 0) + 1);
    if (!counts.size) continue;
    console.log(`- ${inv.nameAr}: ${[...counts.entries()].map(([c, n]) => `${companies.get(c)} (${n} موظف)`).join("، ")}`);
    links += counts.size;
    if (APPLY) await prisma.investor.update({ where: { id: inv.id }, data: { companies: { connect: [...counts.keys()].map((id) => ({ id })) } } });
  }
  console.log(`= ${links} ربط جديد${APPLY ? "" : " — تجربة بس"}`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
