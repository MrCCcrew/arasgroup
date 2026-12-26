import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { assertCompanyAccess, requireRequestSession } from "@/lib/auth/access";
import { companyIndemnity, IndemnityError } from "@/lib/hr/end-of-service";

/** With an employee: what this company owes them. Without one: employees who moved away from it. */
export async function GET(request: NextRequest) {
  const session = await requireRequestSession(request); if (session instanceof NextResponse) return session;
  const query = request.nextUrl.searchParams; const companyId = query.get("companyId") ?? "";
  const denied = assertCompanyAccess(session, companyId); if (denied) return denied;
  const employeeId = query.get("employeeId");
  if (!employeeId) {
    const moved = await prisma.employee.findMany({
      where: { isDeleted: false, companyId: { not: companyId }, transfers: { some: { fromCompanyId: companyId } } },
      select: { id: true, nameAr: true, nameEn: true, employeeNumber: true, joinDate: true, baseSalary: true, company: { select: { nameAr: true } } }, orderBy: { nameAr: "asc" },
    });
    return NextResponse.json({ success: true, data: moved.map(({ company, ...employee }) => ({ ...employee, movedTo: company.nameAr })) });
  }
  const employee = await prisma.employee.findFirst({ where: { id: employeeId, isDeleted: false }, include: { transfers: { orderBy: [{ date: "asc" }, { createdAt: "asc" }] } } });
  if (!employee) return NextResponse.json({ success: false, error: "الموظف غير موجود" }, { status: 404 });
  const lastWorkingDay = new Date(query.get("lastWorkingDay") ?? "");
  if (Number.isNaN(lastWorkingDay.getTime())) return NextResponse.json({ success: false, error: "اختر آخر يوم عمل" }, { status: 400 });
  try { return NextResponse.json({ success: true, data: companyIndemnity(employee, companyId, lastWorkingDay, query.get("terminationType") ?? "TERMINATION") }); }
  catch (error) { if (error instanceof IndemnityError) return NextResponse.json({ success: false, error: error.message }, { status: 400 }); throw error; }
}
