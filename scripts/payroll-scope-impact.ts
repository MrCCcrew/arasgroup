/**
 * Read-only: employees whose residency is sponsored by a company other than the one they work
 * in. Payroll now follows the workplace, so these move from the sponsor's salary batch to
 * their own company's. Shows who paid them last, so the change can be checked. Changes nothing.
 *   npx tsx scripts/payroll-scope-impact.ts
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const rows = await prisma.employee.findMany({
    where: { isDeleted: false, isActive: true, residencyLicenseId: { not: null } },
    select: {
      id: true, nameAr: true, companyId: true,
      company: { select: { nameAr: true } },
      residencyLicense: { select: { licenseNumber: true, companyId: true, company: { select: { nameAr: true } } } },
      salaryPayments: { orderBy: [{ batch: { year: "desc" } }, { batch: { month: "desc" } }], take: 1, select: { batch: { select: { year: true, month: true, company: { select: { nameAr: true } } } } } },
    },
  });
  const moved = rows.filter((e) => e.residencyLicense && e.residencyLicense.companyId !== e.companyId);
  console.log(`# موظفين إقامتهم على شركة غير اللي شغالين فيها: ${moved.length}`);
  console.log(`(الرواتب دلوقتي بتتصرف من الشركة اللي شغالين فيها)\n`);
  const byCompany = new Map<string, typeof moved>();
  for (const e of moved) byCompany.set(e.company.nameAr, [...(byCompany.get(e.company.nameAr) ?? []), e]);
  for (const [company, list] of [...byCompany.entries()].sort()) {
    console.log(`## ${company} (${list.length})`);
    for (const e of list) {
      const last = e.salaryPayments[0]?.batch;
      console.log(`- ${e.nameAr}: إقامة على ${e.residencyLicense!.company.nameAr} (${e.residencyLicense!.licenseNumber})؛ آخر راتب: ${last ? `${last.year}-${last.month} من ${last.company.nameAr}` : "مفيش"}`);
    }
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
