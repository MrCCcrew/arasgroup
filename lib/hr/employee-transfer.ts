import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { lockAdvanceCompany } from "@/lib/hr/employee-advances";
import { allowsCrossCompanyLicenses, getAllowedEmployeeTypes } from "@/lib/hr/company-employee-rules";

/**
 * Moving an employee to another company of the group.
 *
 * From then on they are paid by the new company. Nothing already booked moves: salaries, advances,
 * leave pay and journals stay in the old company's books. Whatever is still open there would be
 * stranded by the move (an advance is only deducted by the company that gave it), so it is a
 * blocker until it is closed.
 */
type Db = Prisma.TransactionClient | typeof prisma;

export class TransferError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

const employeeSelect = {
  id: true, nameAr: true, type: true, companyId: true, branchId: true, civilId: true, investorId: true, isDeleted: true, joinDate: true, baseSalary: true,
  licenseId: true, residencyLicenseId: true, workPermitLicenseId: true,
  company: { select: { nameAr: true, type: true } },
  position: { select: { nameAr: true } },
  driver: { select: { id: true } }, carWashWorker: { select: { id: true } }, user: { select: { id: true } },
} satisfies Prisma.EmployeeSelect;

export async function transferEmployee(db: Db, employeeId: string) {
  const employee = await db.employee.findUnique({ where: { id: employeeId }, select: employeeSelect });
  if (!employee || employee.isDeleted) throw new TransferError("الموظف غير موجود", 404);
  return employee;
}
type TransferEmployee = Awaited<ReturnType<typeof transferEmployee>>;

/** What stops the move, and what the user should know before confirming it. */
export async function checkTransfer(db: Db, employee: TransferEmployee, toCompanyId: string) {
  const { id: employeeId, companyId } = employee;
  const target = await db.company.findFirst({ where: { id: toCompanyId, isActive: true }, select: { id: true, nameAr: true, type: true } });
  if (!target) throw new TransferError("الشركة المنقول إليها غير موجودة", 404);
  if (target.id === companyId) throw new TransferError("الموظف مسجل في هذه الشركة بالفعل");

  const [installments, custodies, vehicles, drafts, sameCivilId, lastPayment, openCalcs, openLeaves, agreements, position, investor] = await Promise.all([
    db.employeeAdvanceInstallment.findMany({ where: { batchId: null, advance: { companyId, employeeId, isCancelled: false } }, select: { amount: true } }),
    db.assetCustody.count({ where: { companyId, employeeId, status: "ACTIVE" } }),
    db.vehicle.count({ where: { companyId, assignedEmployeeId: employeeId, isActive: true } }),
    db.salaryPayment.findMany({ where: { employeeId, batch: { companyId, status: "DRAFT" } }, select: { batch: { select: { month: true, year: true } } } }),
    employee.civilId ? db.employee.findFirst({ where: { companyId: target.id, civilId: employee.civilId }, select: { nameAr: true, isDeleted: true } }) : null,
    db.salaryPayment.findFirst({ where: { employeeId, batch: { companyId, status: { not: "CANCELLED" } } }, orderBy: [{ batch: { year: "desc" } }, { batch: { month: "desc" } }], select: { batch: { select: { month: true, year: true } } } }),
    db.endOfServiceCalc.count({ where: { companyId, employeeId, status: { not: "PAID" } } }),
    db.leavePayCalc.count({ where: { companyId, employeeId, status: { not: "PAID" } } }),
    db.investorAccountAgreement.count({ where: { companyId, employeeId, isActive: true } }),
    employee.position ? db.employeePosition.findFirst({ where: { companyId: target.id, nameAr: employee.position.nameAr, isActive: true }, select: { id: true } }) : null,
    employee.investorId ? db.investor.findFirst({ where: { id: employee.investorId, companies: { some: { id: target.id } } }, select: { id: true } }) : null,
  ]);

  const blockers: string[] = [];
  if (employee.driver || employee.carWashWorker) blockers.push("السائقون وعمال الغسيل ليهم محفظة وعمليات على شركتهم، ولا يمكن نقلهم من هنا");
  if (!getAllowedEmployeeTypes(target.type).some((type) => type === employee.type)) blockers.push("نوع الموظف غير مسموح في الشركة الجديدة");
  if (installments.length) blockers.push(`عليه أقساط سلف لم تُخصم بعد: ${installments.reduce((sum, row) => sum + Number(row.amount), 0).toFixed(3)} د.ك — سدّدها أو ألغِ السلفة أولاً`);
  if (await db.temporaryWorkPermit.count({ where: { companyId, employeeId, endedAt: null } })) blockers.push("شغال بإذن عمل مؤقت على الشركة الحالية — انهِ الإذن من «أذون العمل المؤقتة» أولاً");
  if (custodies) blockers.push(`معه عهد مفتوحة: ${custodies} — سلّمها أولاً`);
  if (vehicles) blockers.push(`مركبات مسلّمة له: ${vehicles} — افصلها عنه أولاً`);
  if (drafts.length) blockers.push(`موجود في مسير رواتب لسه مسودة: ${drafts.map(({ batch }) => `${batch.month}/${batch.year}`).join("، ")} — اعتمده أو شيله منه أولاً`);
  if (sameCivilId) blockers.push(`الرقم المدني مسجل في الشركة الجديدة باسم ${sameCivilId.nameAr}${sameCivilId.isDeleted ? " (محذوف)" : ""}`);

  const notes: string[] = [];
  notes.push(lastPayment
    ? `آخر راتب له في ${employee.company.nameAr}: ${lastPayment.batch.month}/${lastPayment.batch.year}. أي شهر بعده هيتحسب على الشركة الجديدة`
    : `مفيش رواتب مسجلة له في ${employee.company.nameAr}. أي راتب جديد هيتحسب على الشركة الجديدة`);
  if (!employee.joinDate) notes.push("تاريخ الالتحاق مش مسجل، ومن غيره مش هتتحسب مكافأة نهاية الخدمة؛ سجّله من «تعديل»");
  if (openCalcs + openLeaves) notes.push(`له مكافأة نهاية خدمة أو بدل إجازة لسه ما اتصرفش (${openCalcs + openLeaves}) وهيفضل على الشركة القديمة`);
  if (agreements) notes.push(`مربوط باتفاق حساب مسؤول شغال في الشركة القديمة (${agreements})؛ راجعه بعد النقل`);
  if (employee.position && !position) notes.push(`وظيفة «${employee.position.nameAr}» مش موجودة في الشركة الجديدة، فهتتساب فاضية`);
  if (employee.investorId && !investor) notes.push("المسؤول الحالي مش مربوط بالشركة الجديدة، وهيفضل زي ما هو");
  if (employee.user) notes.push("له حساب دخول، وصلاحياته مش بتتغير مع النقل؛ عدّلها من إدارة المستخدمين");

  return { target, blockers, notes, positionId: position?.id ?? null };
}

export interface TransferInput {
  toCompanyId: string; date: Date; branchId: string | null; licenseId: string | null;
  moveResidency: boolean; moveWorkPermit: boolean; reason: string | null;
  /** SPLIT: one service shared by both companies. NEW: it ends here and starts again there. */
  serviceMode: "SPLIT" | "NEW";
}

export async function runTransfer(employeeId: string, userId: string, input: TransferInput) {
  const { companyId } = await transferEmployee(prisma, employeeId);
  return prisma.$transaction(async (tx) => {
    // The same company lock payroll and advances take, always in one order, so neither can be
    // created for this employee while the move is being checked. Locks come before any plain read:
    // MySQL fixes what a transaction sees at its first read, which must not be before the wait.
    for (const id of [companyId, input.toCompanyId].sort()) await lockAdvanceCompany(tx, id);
    await tx.$queryRaw`SELECT id FROM employees WHERE id = ${employeeId} FOR UPDATE`;
    const employee = await transferEmployee(tx, employeeId);
    if (employee.companyId !== companyId) throw new TransferError("الموظف اتنقل بالفعل؛ حدّث الصفحة", 409);
    const { target, blockers, positionId } = await checkTransfer(tx, employee, input.toCompanyId);
    if (blockers.length) throw new TransferError(blockers.join(" • "), 409);

    if (input.licenseId && !(await tx.license.findFirst({ where: { id: input.licenseId, companyId: target.id }, select: { id: true } }))) throw new TransferError("الترخيص المختار ليس من تراخيص الشركة الجديدة");
    if (input.branchId && !(await tx.branch.findFirst({ where: { id: input.branchId, companyId: target.id }, select: { id: true } }))) throw new TransferError("الفرع المختار ليس من فروع الشركة الجديدة");
    if ((input.moveResidency || input.moveWorkPermit) && !input.licenseId) throw new TransferError("اختر الترخيص الجديد لنقل الإقامة أو إذن العمل عليه");

    const previous = await tx.employeeTransfer.findFirst({ where: { employeeId }, orderBy: [{ date: "desc" }, { createdAt: "desc" }], select: { date: true } });
    if (employee.joinDate && input.date < employee.joinDate) throw new TransferError("تاريخ النقل قبل تاريخ التحاق الموظف");
    if (previous && input.date < previous.date) throw new TransferError("تاريخ النقل قبل آخر نقل مسجل للموظف");

    const licenses = {
      licenseId: input.licenseId,
      residencyLicenseId: input.moveResidency ? input.licenseId : employee.residencyLicenseId,
      workPermitLicenseId: input.moveWorkPermit ? input.licenseId : employee.workPermitLicenseId,
    };
    if (!allowsCrossCompanyLicenses(target.type)) {
      const extra = await tx.employeeLicenseAssignment.count({ where: { employeeId } });
      const outside = [licenses.residencyLicenseId, licenses.workPermitLicenseId].some((id) => id && id !== input.licenseId);
      if (extra || outside) throw new TransferError("لا يمكن ربط موظفي شركة الغسيل بتراخيص شركات أخرى");
    }
    await tx.employee.update({ where: { id: employeeId }, data: { companyId: target.id, branchId: input.branchId, positionId, ...licenses } });
    if (input.licenseId) await tx.employeeLicenseAssignment.deleteMany({ where: { employeeId, licenseId: input.licenseId } });

    // Files and alerts are shown per company, so the employee's own ones follow them. Files of
    // payments booked in the old company stay with those payments.
    await tx.attachment.updateMany({
      where: { companyId, refModule: { notIn: ["LICENSE", "END_OF_SERVICE", "LEAVE_PAY", "CONTRACTING", "VEHICLE"] }, OR: [{ entityType: "EMPLOYEE", entityId: employeeId }, { entityType: null, refId: employeeId }] },
      data: { companyId: target.id, branchId: input.branchId },
    });
    await tx.notification.updateMany({ where: { employeeId, companyId }, data: { companyId: target.id, branchId: input.branchId } });

    await tx.employeeTransfer.create({ data: { employeeId, fromCompanyId: companyId, toCompanyId: target.id, date: input.date, serviceMode: input.serviceMode, baseSalary: employee.baseSalary, reason: input.reason, createdById: userId } });
    const values = { date: input.date.toISOString().slice(0, 10), reason: input.reason, serviceMode: input.serviceMode };
    await tx.auditLog.create({ data: {
      userId, companyId: target.id, action: "TRANSFER_EMPLOYEE", module: "hr", resourceId: employeeId, resourceType: "Employee",
      oldValues: { companyId, company: employee.company.nameAr, branchId: employee.branchId, licenseId: employee.licenseId, residencyLicenseId: employee.residencyLicenseId, workPermitLicenseId: employee.workPermitLicenseId },
      newValues: { companyId: target.id, company: target.nameAr, branchId: input.branchId, ...licenses, ...values },
    } });
    return { companyId: target.id };
  }, { timeout: 30000, maxWait: 10000 });
}

/** Previous moves, newest first, for the employee's page. */
export async function transferHistory(employeeId: string) {
  const rows = await prisma.employeeTransfer.findMany({ where: { employeeId }, orderBy: [{ date: "desc" }, { createdAt: "desc" }], select: { id: true, date: true, serviceMode: true, reason: true, fromCompany: { select: { nameAr: true } }, toCompany: { select: { nameAr: true } } } });
  return rows.map((row) => ({ id: row.id, from: row.fromCompany.nameAr, to: row.toCompany.nameAr, date: row.date.toISOString().slice(0, 10), serviceMode: row.serviceMode, reason: row.reason }));
}
