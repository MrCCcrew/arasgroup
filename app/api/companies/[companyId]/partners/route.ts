import { NextRequest, NextResponse } from "next/server";
import { assertCompanyAccess, assertPermission, requireRequestSession } from "@/lib/auth/access";
import { ensurePartnerAccounts } from "@/lib/companies/partners";

/** Opens the missing current accounts of the registered partners. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ companyId: string }> }) {
  const session = await requireRequestSession(request); if (session instanceof NextResponse) return session;
  const { companyId } = await params;
  const denied = assertCompanyAccess(session, companyId) ?? assertPermission(session, "ACCOUNTING", "CREATE", { companyId }); if (denied) return denied;
  try { return NextResponse.json({ success: true, data: { created: await ensurePartnerAccounts(companyId) } }); }
  catch (error) { return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "تعذر فتح الحسابات" }, { status: 400 }); }
}
