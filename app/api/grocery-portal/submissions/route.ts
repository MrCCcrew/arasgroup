import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { POST as submit } from "@/app/api/companies/[companyId]/grocery/submissions/route";
import { getRetailTransactions } from "@/lib/grocery/transactions";
import { prisma } from "@/lib/db";

async function employeeCompany() {
  const session = await getSession();
  if (!session || String(session.accountType) !== "GROCERY_EMPLOYEE") return null;
  const companyId = session.roles.find((role) => role.name === "GROCERY_EMPLOYEE")?.companyId;
  return companyId ? { session, companyId } : null;
}

export async function GET() {
  const current = await employeeCompany();
  if (!current) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 403 });
  const [transactions, company, bound] = await Promise.all([
    getRetailTransactions(current.companyId, current.session.id),
    prisma.company.findUnique({ where: { id: current.companyId }, select: { type: true, nameAr: true } }),
    prisma.userBranchAccess.findFirst({ where: { userId: current.session.id, companyId: current.companyId }, select: { branch: { select: { nameAr: true, activityType: true } } } }),
  ]);
  // companyType is the activity the employee works under: the branch's own activity when bound to one.
  const activity = bound?.branch.activityType ?? company?.type ?? null;
  return NextResponse.json({ success: true, data: { transactions, companyType: activity, branchName: bound?.branch.nameAr ?? null, companyName: company?.nameAr ?? null } });
}

export async function POST(request: NextRequest) {
  const current = await employeeCompany();
  if (!current) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 403 });
  return submit(request, { params: Promise.resolve({ companyId: current.companyId }) });
}
