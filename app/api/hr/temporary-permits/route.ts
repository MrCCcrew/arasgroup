import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { assertCompanyAccess, assertPermission, requireRequestSession } from "@/lib/auth/access";
import { getAccessibleBranchIds, hasPermission } from "@/lib/auth/permissions";
import { addTemporaryWorker, temporaryWorkerTypes } from "@/lib/hr/temporary-permits";
import { permitDaysLeft, permitStatus } from "@/lib/hr/temporary-permit-dates";
import { permitFailed, permitTerms, permitTermsSchema } from "./shared";

const schema = permitTermsSchema.extend({
  companyId: z.string().min(1),
  nameAr: z.string().trim().min(2, "اكتب اسم الموظف").max(191),
  civilId: z.string().trim().regex(/^\d{12}$/, "الرقم المدني لازم يكون 12 رقم"),
  type: z.string(), phone: z.string().trim().max(50).nullish(),
  salary: z.coerce.number({ invalid_type_error: "اكتب الراتب" }).positive("اكتب الراتب").max(1_000_000),
  attachExisting: z.boolean().default(false),
});

export async function GET(request: NextRequest) {
  const session = await requireRequestSession(request); if (session instanceof NextResponse) return session;
  const companyId = request.nextUrl.searchParams.get("companyId") ?? "";
  const denied = assertCompanyAccess(session, companyId) ?? assertPermission(session, "HR", "VIEW", { companyId }); if (denied) return denied;
  const branchIds = getAccessibleBranchIds(session, companyId);
  const [company, permits] = await Promise.all([
    prisma.company.findUnique({ where: { id: companyId }, select: { type: true } }),
    prisma.temporaryWorkPermit.findMany({
      where: { companyId, employee: { isDeleted: false, ...(branchIds.length ? { OR: [{ branchId: { in: branchIds } }, { branchId: null }] } : {}) } },
      include: { employee: { select: { nameAr: true, civilId: true, phone: true, baseSalary: true, isActive: true } } }, orderBy: [{ startDate: "desc" }, { createdAt: "desc" }],
    }),
  ]);
  // The newest permit speaks for the worker; the older ones are listed under it.
  const workers = new Map<string, typeof permits>();
  for (const permit of permits) workers.set(permit.employeeId, [...(workers.get(permit.employeeId) ?? []), permit]);
  // Renewed ahead of time: the earlier permit still covers today, so the worker is on a valid one.
  const statusOf = (permit: (typeof permits)[number], earlier?: (typeof permits)[number]) => {
    if (!permit.employee.isActive) return "ENDED" as const; // deactivated from the employees page
    const status = permitStatus(permit);
    return status === "UPCOMING" && earlier && !earlier.endedAt && permitDaysLeft(earlier.endDate) >= 0 ? "ACTIVE" as const : status;
  };
  const day = (date: Date | null) => date && date.toISOString().slice(0, 10);
  const data = [...workers.values()].map(([permit, ...earlier]) => ({
    id: permit.id, employeeId: permit.employeeId, nameAr: permit.employee.nameAr, civilId: permit.employee.civilId, phone: permit.employee.phone, salary: Number(permit.employee.baseSalary ?? 0),
    sponsorFileNumber: permit.sponsorFileNumber, durationMonths: permit.durationMonths, startDate: day(permit.startDate), endDate: day(permit.endDate), endedAt: day(permit.endedAt), notes: permit.notes, isActive: permit.employee.isActive,
    status: statusOf(permit, earlier[0]), daysLeft: permitDaysLeft(permit.endDate),
    earlier: earlier.map((old) => ({ id: old.id, durationMonths: old.durationMonths, startDate: day(old.startDate), endDate: day(old.endDate), sponsorFileNumber: old.sponsorFileNumber })),
  })).sort((a, b) => Number(a.status === "ENDED") - Number(b.status === "ENDED") || (a.endDate ?? "").localeCompare(b.endDate ?? ""));
  const can = (action: "CREATE" | "UPDATE") => hasPermission(session, "HR", action, { companyId });
  return NextResponse.json({ success: true, data, types: temporaryWorkerTypes(company?.type ?? ""), can: { add: can("CREATE"), edit: can("UPDATE") } });
}

export async function POST(request: NextRequest) {
  const session = await requireRequestSession(request); if (session instanceof NextResponse) return session;
  try {
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ success: false, error: parsed.error.errors[0].message }, { status: 400 });
    const data = parsed.data;
    const denied = assertCompanyAccess(session, data.companyId) ?? assertPermission(session, "HR", "CREATE", { companyId: data.companyId }); if (denied) return denied;
    const permit = await addTemporaryWorker(data.companyId, session.id, { nameAr: data.nameAr, civilId: data.civilId, type: data.type, phone: data.phone || null, salary: data.salary, attachExisting: data.attachExisting }, permitTerms(data));
    return NextResponse.json({ success: true, data: permit }, { status: 201 });
  } catch (error) { return permitFailed(error); }
}
