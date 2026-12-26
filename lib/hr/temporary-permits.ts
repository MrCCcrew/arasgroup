import type { EmployeeType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getAllowedEmployeeTypes } from "@/lib/hr/company-employee-rules";
import { permitAlertDays, permitDaysLeft, permitEndDate } from "@/lib/hr/temporary-permit-dates";

/**
 * Workers whose residency is on a company outside the group, working here on an official temporary
 * work permit. Each is a normal employee of the company, so payroll, advances and files work as for
 * anyone else; the permits are kept beside them, one row per permit, so renewals keep their history.
 */
export class PermitError extends Error {
  constructor(message: string, readonly status = 400, readonly existing?: { nameAr: string; isActive: boolean }) { super(message); }
}

/** Drivers and wash staff need their own records (wallet, vehicle), which this form does not create. */
export function temporaryWorkerTypes(companyType: string): EmployeeType[] {
  const special = ["DRIVER", "DELIVERY_DRIVER", "CAR_WASH_DRIVER", "CAR_WASH_WORKER"];
  return getAllowedEmployeeTypes(companyType).filter((type) => !special.includes(type));
}

export interface PermitTerms { sponsorFileNumber: string; durationMonths: number; startDate: Date; notes: string | null }
const permitData = (terms: PermitTerms) => ({ ...terms, endDate: permitEndDate(terms.startDate, terms.durationMonths) });
const audit = (companyId: string, userId: string, action: string, employeeId: string, values: object, oldValues?: object) =>
  ({ data: { companyId, userId, action, module: "hr", resourceId: employeeId, resourceType: "TemporaryWorkPermit", newValues: JSON.parse(JSON.stringify(values)), oldValues: oldValues && JSON.parse(JSON.stringify(oldValues)) } });

export async function addTemporaryWorker(companyId: string, userId: string, worker: { nameAr: string; civilId: string; type: string; phone: string | null; salary: number; attachExisting: boolean }, terms: PermitTerms) {
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { type: true } });
  if (!company) throw new PermitError("الشركة غير موجودة", 404);
  const type = temporaryWorkerTypes(company.type).find((value) => value === worker.type);
  if (!type) throw new PermitError("اختر نوع الموظف");

  const known = await prisma.employee.findMany({ where: { civilId: worker.civilId }, select: { id: true, companyId: true, nameAr: true, isActive: true, isDeleted: true, joinDate: true, company: { select: { nameAr: true } }, temporaryPermits: { where: { endedAt: null }, select: { id: true } } } });
  const elsewhere = known.find((employee) => employee.companyId !== companyId && employee.isActive && !employee.isDeleted);
  if (elsewhere) throw new PermitError(`الرقم المدني مسجل لموظف شغال في «${elsewhere.company.nameAr}» من شركات المجموعة (${elsewhere.nameAr})؛ اختار «موظف من المجموعة» بدل ما تسجله من جديد`, 409);
  const existing = known.find((employee) => employee.companyId === companyId);
  if (existing?.isDeleted) throw new PermitError(`الرقم المدني مسجل لموظف محذوف في الشركة (${existing.nameAr})؛ استرجعه أو احذفه نهائياً أولاً`, 409);
  if (existing?.isActive && existing.temporaryPermits.length) throw new PermitError(`${existing.nameAr} عنده إذن عمل مؤقت بالفعل؛ استخدم «تجديد»`, 409);
  if (existing && !worker.attachExisting) throw new PermitError("الرقم المدني مسجل في الشركة بالفعل", 409, { nameAr: existing.nameAr, isActive: existing.isActive });

  const permit = { ...permitData(terms), companyId, createdById: userId };
  return prisma.$transaction(async (tx) => {
    // Someone coming back keeps their record; the time away is not service, so it starts again.
    const employee = existing
      ? await tx.employee.update({ where: { id: existing.id }, data: { baseSalary: worker.salary, ...(existing.isActive ? {} : { isActive: true, employmentStatus: "ACTIVE", endDate: null, joinDate: terms.startDate }) }, select: { id: true } })
      : await tx.employee.create({ data: { companyId, nameAr: worker.nameAr, civilId: worker.civilId, type, phone: worker.phone, baseSalary: worker.salary, joinDate: terms.startDate }, select: { id: true } });
    if (existing) await tx.temporaryWorkPermit.updateMany({ where: { employeeId: existing.id, endedAt: null }, data: { endedAt: terms.startDate } });
    const created = await tx.temporaryWorkPermit.create({ data: { ...permit, employeeId: employee.id } });
    await tx.auditLog.create(audit(companyId, userId, "ADD_TEMPORARY_PERMIT", employee.id, { ...created, salary: worker.salary, existingEmployee: !!existing }));
    return created;
  });
}

/** What a group employee's record must have before a permit can be issued from it. */
const groupEmployeeSelect = { id: true, companyId: true, nameAr: true, civilId: true, isActive: true, isDeleted: true, licenseId: true, residencyLicenseId: true, workPermitLicenseId: true, baseSalary: true, company: { select: { nameAr: true } }, residencyLicense: { select: { id: true, companyId: true, commercialNameAr: true, licenseNumber: true, fileNumber: true } }, temporaryPermits: { where: { endedAt: null }, select: { id: true } } } as const;

/** Who may be given a permit from this company's page, and every license in the group they may work for. */
export async function groupPermitCandidates(companyId: string, staffCompanyIds: string[], workCompanyIds: string[], branchIds: string[] = []) {
  const [employees, licenses] = await Promise.all([
    prisma.employee.findMany({ where: { companyId: { in: staffCompanyIds }, isActive: true, isDeleted: false, residencyLicenseId: { not: null }, temporaryPermits: { none: { endedAt: null } }, ...(branchIds.length ? { OR: [{ companyId: { not: companyId } }, { branchId: { in: branchIds } }, { branchId: null }] } : {}) }, select: groupEmployeeSelect, orderBy: { nameAr: "asc" } }),
    prisma.license.findMany({ where: { companyId: { in: workCompanyIds }, status: "ACTIVE", company: { isActive: true } }, select: { id: true, companyId: true, commercialNameAr: true, licenseNumber: true, isMainLicense: true, company: { select: { nameAr: true } } }, orderBy: [{ isMainLicense: "desc" }, { commercialNameAr: "asc" }] }),
  ]);
  const people = employees.map((e) => ({
    id: e.id, nameAr: e.nameAr, civilId: e.civilId, companyId: e.companyId, companyNameAr: e.company.nameAr, here: e.companyId === companyId || e.residencyLicense!.companyId === companyId,
    workLicenseId: licenses.some((l) => l.id === e.licenseId && l.id !== e.residencyLicenseId) ? e.licenseId : null,
    residency: { id: e.residencyLicense!.id, nameAr: e.residencyLicense!.commercialNameAr, licenseNumber: e.residencyLicense!.licenseNumber, fileNumber: e.residencyLicense!.fileNumber },
  }));
  // One group per company, this one first.
  const companies = new Map<string, { id: string; nameAr: string; licenses: { id: string; nameAr: string; licenseNumber: string; isMain: boolean }[] }>();
  for (const l of [...licenses].sort((x, y) => Number(y.companyId === companyId) - Number(x.companyId === companyId) || x.company.nameAr.localeCompare(y.company.nameAr, "ar"))) {
    const group = companies.get(l.companyId) ?? { id: l.companyId, nameAr: l.company.nameAr, licenses: [] };
    group.licenses.push({ id: l.id, nameAr: l.commercialNameAr, licenseNumber: l.licenseNumber, isMain: l.isMainLicense }); companies.set(l.companyId, group);
  }
  return { people: people.sort((x, y) => Number(y.here) - Number(x.here) || Number(!!y.workLicenseId) - Number(!!x.workLicenseId)), companies: [...companies.values()] };
}

/**
 * A permit for someone already in the group: residency on one license, work on another. The record,
 * payroll and service stay where they are; only the licenses on the file follow the permit.
 */
export async function addGroupPermit(companyId: string, userId: string, employeeId: string, workLicenseId: string, terms: Omit<PermitTerms, "sponsorFileNumber">) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM employees WHERE id = ${employeeId} FOR UPDATE`;
    const employee = await tx.employee.findUnique({ where: { id: employeeId }, select: groupEmployeeSelect });
    if (!employee || employee.isDeleted || !employee.isActive) throw new PermitError("الموظف غير موجود أو غير نشط", 404);
    const sponsor = employee.residencyLicense; if (!sponsor) throw new PermitError(`سجل «ترخيص الإقامة» في ملف ${employee.nameAr} الأول`);
    if (!sponsor.fileNumber?.trim()) throw new PermitError(`رقم الملف ناقص في ترخيص الإقامة ${sponsor.licenseNumber} (${sponsor.commercialNameAr})؛ اكتبه في الترخيص الأول`);
    const work = await tx.license.findFirst({ where: { id: workLicenseId, companyId, status: "ACTIVE" }, select: { id: true } });
    if (!work) throw new PermitError("اختر ترخيص ساري من تراخيص الشركة دي");
    if (work.id === sponsor.id) throw new PermitError("إقامة الموظف على نفس الترخيص، فمش محتاج إذن مؤقت");
    if (employee.temporaryPermits.length || await tx.temporaryWorkPermit.count({ where: { employeeId, endedAt: null } })) throw new PermitError(`${employee.nameAr} عنده إذن عمل مؤقت بالفعل؛ جدده أو انهيه الأول`, 409);
    const created = await tx.temporaryWorkPermit.create({ data: { ...permitData({ ...terms, sponsorFileNumber: sponsor.fileNumber.trim() }), companyId, employeeId, sponsorLicenseId: sponsor.id, workLicenseId: work.id, createdById: userId } });
    await tx.employee.update({ where: { id: employeeId }, data: { workPermitLicenseId: work.id, ...(employee.companyId === companyId ? { licenseId: work.id } : {}) } });
    await tx.auditLog.create(audit(companyId, userId, "ADD_TEMPORARY_PERMIT", employeeId, created, { licenseId: employee.licenseId, workPermitLicenseId: employee.workPermitLicenseId }));
    return created;
  });
}

async function openPermit(permitId: string) {
  const permit = await prisma.temporaryWorkPermit.findUnique({ where: { id: permitId } });
  if (!permit) throw new PermitError("إذن العمل غير موجود", 404);
  const latest = await prisma.temporaryWorkPermit.findFirst({ where: { employeeId: permit.employeeId }, orderBy: { startDate: "desc" }, select: { id: true } });
  if (permit.endedAt || latest?.id !== permit.id) throw new PermitError("الإذن ده اتجدد أو انتهى؛ حدّث الصفحة", 409);
  return permit;
}

/** Inside the group the file number comes from the residency license, not from typing. */
const keepSponsor = (terms: PermitTerms, current: { sponsorLicenseId: string | null; sponsorFileNumber: string }) => (current.sponsorLicenseId ? { ...terms, sponsorFileNumber: current.sponsorFileNumber } : terms);

/** A new permit after the current one, which stays in the history. */
export async function renewPermit(permitId: string, userId: string, terms: PermitTerms) {
  const current = await openPermit(permitId);
  if (terms.startDate <= current.endDate) throw new PermitError(`الإذن الحالي ساري لحد ${current.endDate.toISOString().slice(0, 10)}؛ التجديد يبدأ بعده`);
  return prisma.$transaction(async (tx) => {
    // Marked only once, so a second renewal sent at the same moment finds nothing to renew.
    const claimed = await tx.temporaryWorkPermit.updateMany({ where: { id: permitId, endedAt: null, renewed: false }, data: { renewed: true } });
    if (!claimed.count) throw new PermitError("الإذن ده اتجدد أو انتهى؛ حدّث الصفحة", 409);
    const created = await tx.temporaryWorkPermit.create({ data: { ...permitData(keepSponsor(terms, current)), companyId: current.companyId, employeeId: current.employeeId, sponsorLicenseId: current.sponsorLicenseId, workLicenseId: current.workLicenseId, createdById: userId } });
    await tx.auditLog.create(audit(current.companyId, userId, "RENEW_TEMPORARY_PERMIT", current.employeeId, created, current));
    return created;
  });
}

/** Fixes a permit typed wrongly. */
export async function editPermit(permitId: string, userId: string, terms: PermitTerms) {
  const current = await openPermit(permitId);
  const previous = await prisma.temporaryWorkPermit.findFirst({ where: { employeeId: current.employeeId, id: { not: permitId }, endedAt: null }, orderBy: { endDate: "desc" }, select: { endDate: true } });
  if (previous && terms.startDate <= previous.endDate) throw new PermitError(`الإذن السابق ساري لحد ${previous.endDate.toISOString().slice(0, 10)}؛ اختر تاريخ بداية بعده`);
  return prisma.$transaction(async (tx) => {
    const updated = await tx.temporaryWorkPermit.update({ where: { id: permitId }, data: permitData(keepSponsor(terms, current)) });
    await tx.auditLog.create(audit(current.companyId, userId, "EDIT_TEMPORARY_PERMIT", current.employeeId, updated, current));
    return updated;
  });
}

/**
 * The permit is over: the worker leaves, or stays employed. For a group employee who stays, either the
 * residency moved to the work license, or they go back to the license their residency is on.
 */
export async function endPermit(permitId: string, userId: string, date: Date, staysEmployed: boolean, residencyMoved = false) {
  const current = await openPermit(permitId);
  if (date < current.startDate) throw new PermitError("تاريخ الإنهاء قبل بداية الإذن");
  return prisma.$transaction(async (tx) => {
    await tx.temporaryWorkPermit.updateMany({ where: { employeeId: current.employeeId, endedAt: null }, data: { endedAt: date } });
    if (staysEmployed && current.sponsorLicenseId && current.workLicenseId) {
      const employee = await tx.employee.findUniqueOrThrow({ where: { id: current.employeeId }, select: { companyId: true, licenseId: true, workPermitLicenseId: true } });
      const sponsor = await tx.license.findUniqueOrThrow({ where: { id: current.sponsorLicenseId }, select: { companyId: true } });
      if (residencyMoved && employee.companyId !== current.companyId) throw new PermitError("ملفه في شركة تانية؛ انهِ الإذن ويرجع لترخيصه، وبعدين استخدم «نقل لشركة أخرى» عشان الراتب والملف يتنقلوا معاه");
      const back = residencyMoved ? current.workLicenseId : current.sponsorLicenseId;
      await tx.employee.update({ where: { id: current.employeeId }, data: {
        ...(residencyMoved ? { residencyLicenseId: back } : {}),
        // A license changed by hand since the permit was issued is left as it is.
        ...(employee.workPermitLicenseId === current.workLicenseId ? { workPermitLicenseId: back } : {}),
        ...(!residencyMoved && employee.licenseId === current.workLicenseId && sponsor.companyId === employee.companyId ? { licenseId: back } : {}),
      } });
    }
    if (!staysEmployed) await tx.employee.update({ where: { id: current.employeeId }, data: { isActive: false, employmentStatus: "EXITED", endDate: date } });
    await tx.auditLog.create(audit(current.companyId, userId, "END_TEMPORARY_PERMIT", current.employeeId, { date, staysEmployed, residencyMoved }, current));
  });
}

/** Each worker's latest permit in the given companies, only for people still working there. */
export async function currentPermits(companyIds: string[], branchIds: string[] = []) {
  if (!companyIds.length) return [];
  return prisma.temporaryWorkPermit.findMany({
    where: { companyId: { in: companyIds }, endedAt: null, renewed: false, OR: [{ sponsorLicenseId: { not: null } }, { employee: { companyId: { in: companyIds } } }], employee: { isActive: true, isDeleted: false, ...(branchIds.length ? { OR: [{ branchId: { in: branchIds } }, { branchId: null }, { companyId: { notIn: companyIds } }] } : {}) } },
    select: { id: true, companyId: true, employeeId: true, sponsorFileNumber: true, durationMonths: true, startDate: true, endDate: true, company: { select: { nameAr: true } }, employee: { select: { nameAr: true, nameEn: true, employeeNumber: true, civilId: true, phone: true, baseSalary: true, branchId: true } } },
    orderBy: { endDate: "asc" },
  });
}

/** Those already over or close enough to it to warn about. */
export async function permitsToRenew(companyIds: string[], branchIds: string[] = []) {
  return (await currentPermits(companyIds, branchIds)).map((permit) => ({ ...permit, daysLeft: permitDaysLeft(permit.endDate) })).filter((permit) => permit.daysLeft <= permitAlertDays(permit.durationMonths));
}
