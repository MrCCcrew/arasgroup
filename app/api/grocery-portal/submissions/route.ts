import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { POST as submit } from "@/app/api/companies/[companyId]/grocery/submissions/route";
import { getRetailTransactions } from "@/lib/grocery/transactions";
import { prisma } from "@/lib/db";
import { kuwaitDay, retailRecord, retailUpdateError, retailUpdateSchema, updateRetailRecord } from "@/lib/retail/update-record";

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
  const today = kuwaitDay(new Date());
  return NextResponse.json({ success: true, data: {
    transactions: transactions.map((t) => ({ ...t, editable: t.kind !== "STATEMENT" && kuwaitDay(t.createdAt) === today })),
    totals: await myTotals(current.companyId, current.session.id),
    companyType: activity, branchName: bound?.branch.nameAr ?? null, companyName: company?.nameAr ?? null,
  } });
}

/** Totals of what this employee recorded, today and this month (Kuwait time), per kind and method. */
async function myTotals(companyId: string, userId: string) {
  const now = new Date();
  const dayStart = new Date(`${kuwaitDay(now)}T00:00:00+03:00`);
  const monthStart = new Date(`${kuwaitDay(now).slice(0, 7)}-01T00:00:00+03:00`);
  const sum = async (range: Date) => {
    const where = { companyId, createdById: userId, date: { gte: range } };
    const [sales, purchases, expenses, deposits] = await Promise.all([
      prisma.grocerySaleInvoice.groupBy({ by: ["paymentMethod"], where, _sum: { amount: true }, _count: true }),
      prisma.groceryPurchaseInvoice.groupBy({ by: ["paymentMethod"], where, _sum: { amount: true }, _count: true }),
      prisma.groceryOperatingExpense.groupBy({ by: ["paymentMethod"], where, _sum: { amount: true }, _count: true }),
      prisma.groceryDepositReceipt.groupBy({ by: ["paymentMethod"], where, _sum: { amount: true }, _count: true }),
    ]);
    const shape = (rows: { paymentMethod: string | null; _sum: { amount: unknown }; _count: number }[]) => ({
      total: rows.reduce((t, r) => t + Number(r._sum.amount ?? 0), 0),
      count: rows.reduce((t, r) => t + r._count, 0),
      byMethod: Object.fromEntries(rows.map((r) => [r.paymentMethod ?? "—", Number(r._sum.amount ?? 0)])),
    });
    return { SALE: shape(sales), PURCHASE: shape(purchases), EXPENSE: shape(expenses), DEPOSIT: shape(deposits) };
  };
  const [day, month] = await Promise.all([sum(dayStart), sum(monthStart)]);
  return { today: day, month };
}

/** The employee fixes a record they uploaded, on the same day only (after that, the office does). */
export async function PATCH(request: NextRequest) {
  const current = await employeeCompany();
  if (!current) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 403 });
  const parsed = retailUpdateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "راجع البيانات" }, { status: 400 });
  const data = parsed.data;
  const invalid = retailUpdateError(data); if (invalid) return NextResponse.json({ success: false, error: invalid }, { status: 400 });
  const record = await retailRecord(data.kind, data.id);
  if (!record || record.companyId !== current.companyId || record.createdById !== current.session.id) return NextResponse.json({ success: false, error: "العملية غير موجودة" }, { status: 404 });
  if (kuwaitDay(record.createdAt) !== kuwaitDay(new Date())) return NextResponse.json({ success: false, error: "التعديل متاح في نفس يوم الرفع بس؛ كلّم المكتب" }, { status: 400 });
  try { return NextResponse.json({ success: true, data: await updateRetailRecord(current.companyId, current.session.id, data, record) }); }
  catch (error) { return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "تعذر التعديل" }, { status: 500 }); }
}

export async function POST(request: NextRequest) {
  const current = await employeeCompany();
  if (!current) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 403 });
  return submit(request, { params: Promise.resolve({ companyId: current.companyId }) });
}
