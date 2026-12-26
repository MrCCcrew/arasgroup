import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { assertCompanyAccess, assertPermission, requireRequestSession } from "@/lib/auth/access";
import { hasPermission } from "@/lib/auth/permissions";
import type { SessionUser } from "@/lib/types";
import { checkTransfer, runTransfer, transferEmployee, TransferError, transferHistory } from "@/lib/hr/employee-transfer";

interface Ctx { params: Promise<{ employeeId: string }> }

const schema = z.object({
  toCompanyId: z.string().min(1, "اختر الشركة الجديدة"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "اختر تاريخ النقل"),
  branchId: z.string().nullish(), licenseId: z.string().nullish(),
  moveResidency: z.boolean().default(false), moveWorkPermit: z.boolean().default(false),
  serviceMode: z.enum(["SPLIT", "NEW"], { errorMap: () => ({ message: "اختر طريقة حساب مكافأة نهاية الخدمة" }) }),
  reason: z.string().trim().max(500).nullish(),
});

/** Leaving a company needs edit rights there; joining one needs the right to add employees to it. */
const mayLeave = (session: SessionUser, companyId: string) => assertCompanyAccess(session, companyId) ?? assertPermission(session, "HR", "UPDATE", { companyId });
const mayJoin = (session: SessionUser, companyId: string) => assertCompanyAccess(session, companyId) ?? assertPermission(session, "HR", "CREATE", { companyId });

function failed(error: unknown) {
  if (error instanceof TransferError) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
  if ((error as { code?: string })?.code === "P2002") return NextResponse.json({ success: false, error: "الموظف مسجل بالفعل في الشركة الجديدة" }, { status: 409 });
  console.error("TRANSFER_EMPLOYEE_ERROR", error);
  return NextResponse.json({ success: false, error: "تعذر النقل؛ لم يتغير شيء" }, { status: 500 });
}

/** Without a company: where the employee can go and earlier moves. With one: what the move involves. */
export async function GET(request: NextRequest, { params }: Ctx) {
  const session = await requireRequestSession(request); if (session instanceof NextResponse) return session;
  try {
    const employee = await transferEmployee(prisma, (await params).employeeId);
    const denied = mayLeave(session, employee.companyId); if (denied) return denied;
    const toCompanyId = request.nextUrl.searchParams.get("toCompanyId");
    if (!toCompanyId) {
      const companies = await prisma.company.findMany({ where: { isActive: true, id: { not: employee.companyId } }, select: { id: true, nameAr: true, nameEn: true }, orderBy: { nameAr: "asc" } });
      return NextResponse.json({ success: true, data: { companyId: employee.companyId, companies: companies.filter(({ id }) => hasPermission(session, "HR", "CREATE", { companyId: id })), history: await transferHistory(employee.id) } });
    }
    const refused = mayJoin(session, toCompanyId); if (refused) return refused;
    const [{ blockers, notes }, licenses, branches] = await Promise.all([
      checkTransfer(prisma, employee, toCompanyId),
      prisma.license.findMany({ where: { companyId: toCompanyId, status: "ACTIVE" }, select: { id: true, commercialNameAr: true, licenseNumber: true, isMainLicense: true }, orderBy: [{ isMainLicense: "desc" }, { commercialNameAr: "asc" }] }),
      prisma.branch.findMany({ where: { companyId: toCompanyId, isActive: true }, select: { id: true, nameAr: true }, orderBy: { nameAr: "asc" } }),
    ]);
    return NextResponse.json({ success: true, data: { blockers, notes, licenses, branches } });
  } catch (error) { return failed(error); }
}

export async function POST(request: NextRequest, { params }: Ctx) {
  const session = await requireRequestSession(request); if (session instanceof NextResponse) return session;
  try {
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new TransferError(parsed.error.errors[0].message);
    const data = parsed.data; const date = new Date(data.date);
    const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10); // Kuwait
    if (Number.isNaN(date.getTime()) || data.date > today) throw new TransferError("تاريخ النقل لا يمكن أن يكون بعد اليوم");
    const { employeeId } = await params;
    const denied = mayLeave(session, (await transferEmployee(prisma, employeeId)).companyId) ?? mayJoin(session, data.toCompanyId); if (denied) return denied;
    const result = await runTransfer(employeeId, session.id, { toCompanyId: data.toCompanyId, date, branchId: data.branchId || null, licenseId: data.licenseId || null, moveResidency: data.moveResidency, moveWorkPermit: data.moveWorkPermit, serviceMode: data.serviceMode, reason: data.reason || null });
    return NextResponse.json({ success: true, data: result });
  } catch (error) { return failed(error); }
}
