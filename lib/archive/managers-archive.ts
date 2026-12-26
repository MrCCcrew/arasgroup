import { prisma } from "@/lib/db";

export type ArchiveSheet = { name: string; cols: string[]; rows: (string | number)[][] };
const day = (value: Date | null | undefined) => (value ? value.toISOString().slice(0, 10) : "");
const sum = (items: { amount: unknown }[]) => items.reduce((total, item) => total + Number(item.amount), 0);

/** Everything ever recorded in the closed managers section for one company, as plain tables. */
export async function managersArchive(companyId: string): Promise<ArchiveSheet[]> {
  const investor = { select: { nameAr: true } } as const;
  const [people, agreements, claims, charges, batches, profiles, collections] = await Promise.all([
    prisma.investor.findMany({ where: { OR: [{ companies: { some: { id: companyId } } }, { ownedCompanies: { some: { id: companyId } } }, { licenses: { some: { companyId } } }, { investorBranches: { some: { branch: { companyId } } } }] }, include: { licenses: { where: { companyId }, select: { licenseNumber: true } } }, orderBy: { nameAr: "asc" } }),
    prisma.investorAccountAgreement.findMany({ where: { companyId }, include: { investor, license: { select: { licenseNumber: true } } }, orderBy: { createdAt: "asc" } }),
    prisma.investorClaim.findMany({ where: { companyId }, include: { investor, lines: true, payments: true }, orderBy: { claimDate: "asc" } }),
    prisma.managerCharge.findMany({ where: { companyId }, include: { investor, payments: true }, orderBy: [{ year: "asc" }, { month: "asc" }] }),
    prisma.managerSalaryBatch.findMany({ where: { companyId }, include: { investor, lines: true, payments: true }, orderBy: [{ year: "asc" }, { month: "asc" }] }),
    prisma.investorSalaryFundingProfile.findMany({ where: { companyId }, include: { investor }, orderBy: { createdAt: "asc" } }),
    prisma.investorSalaryCollection.findMany({ where: { companyId }, include: { investor }, orderBy: [{ year: "asc" }, { month: "asc" }] }),
  ]);
  return [
    { name: "المسؤولون", cols: ["الاسم", "الرقم المدني", "الهاتف", "التراخيص", "ملاحظات"], rows: people.map((p) => [p.nameAr, p.civilId ?? "", p.phone ?? "", p.licenses.map((l) => l.licenseNumber).join("، "), p.notes ?? ""]) },
    { name: "اتفاقات الرسوم", cols: ["المسؤول", "البيان", "الترخيص", "النوع", "الدورة", "المبلغ", "البداية", "سارية وقت القفل", "ملاحظات"], rows: agreements.map((a) => [a.investor.nameAr, a.titleAr, a.license?.licenseNumber ?? "", a.chargeCategory, a.billingCycle, Number(a.amount), day(a.startDate), a.isActive ? "نعم" : "لا", a.notes ?? ""]) },
    { name: "المطالبات", cols: ["المسؤول", "البيان", "النوع", "التاريخ", "الاستحقاق", "المطلوب", "الرسوم الفعلية", "المدفوع", "الحالة", "ملاحظات"], rows: claims.map((c) => [c.investor.nameAr, c.descriptionAr, c.type, day(c.claimDate), day(c.dueDate), c.lines.reduce((total, line) => total + Number(line.collectedAmount), 0), c.lines.reduce((total, line) => total + Number(line.actualAmount), 0), sum(c.payments), c.status, c.notes ?? ""]) },
    { name: "الاستحقاقات", cols: ["المسؤول", "البيان", "النوع", "الشهر", "السنة", "المطلوب", "المدفوع", "ملاحظات"], rows: charges.map((c) => [c.investor.nameAr, c.title, c.type, c.month ?? "", c.year, Number(c.amount), sum(c.payments), c.notes ?? ""]) },
    { name: "رواتب المسؤولين", cols: ["المسؤول", "الشهر", "السنة", "عدد العمال", "الرواتب", "عمولة البنك", "المدفوع", "ملاحظات"], rows: batches.map((b) => [b.investor.nameAr, b.month, b.year, b.lines.length, sum(b.lines), Number(b.bankCommission), sum(b.payments), b.notes ?? ""]) },
    { name: "تمويل الرواتب", cols: ["المسؤول", "عدد العمال", "المبلغ الشهري", "ملاحظات"], rows: profiles.map((p) => [p.investor.nameAr, p.workersCount, Number(p.monthlyAmount), p.notes ?? ""]) },
    { name: "تحصيل الرواتب", cols: ["المسؤول", "الشهر", "السنة", "المبلغ", "التاريخ", "الحالة", "ملاحظات"], rows: collections.map((c) => [c.investor.nameAr, c.month, c.year, Number(c.collectedAmount), day(c.collectedDate), c.status, c.notes ?? ""]) },
  ];
}
