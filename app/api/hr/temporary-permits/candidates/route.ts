import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { assertCompanyAccess, assertPermission, requireRequestSession } from "@/lib/auth/access";
import { getAccessibleBranchIds, hasPermission } from "@/lib/auth/permissions";
import { groupPermitCandidates } from "@/lib/hr/temporary-permits";

/** Group employees who may be given a permit to work here, from the companies this user manages staff in. */
export async function GET(request: NextRequest) {
  const session = await requireRequestSession(request); if (session instanceof NextResponse) return session;
  const companyId = request.nextUrl.searchParams.get("companyId") ?? "";
  const denied = assertCompanyAccess(session, companyId) ?? assertPermission(session, "HR", "CREATE", { companyId }); if (denied) return denied;
  const companies = await prisma.company.findMany({ where: { isActive: true, ...(session.isSuperAdmin ? {} : { id: { in: session.companyAccess } }) }, select: { id: true } });
  const allowed = (action: "CREATE" | "UPDATE") => companies.map((c) => c.id).filter((id) => hasPermission(session, "HR", action, { companyId: id }));
  return NextResponse.json({ success: true, data: await groupPermitCandidates(companyId, allowed("UPDATE"), allowed("CREATE"), getAccessibleBranchIds(session, companyId)) }, { headers: { "Cache-Control": "no-store" } });
}
