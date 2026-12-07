import type { CompanyType, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { companyChartTemplate } from "@/lib/accounting/company-chart";

/** Activities that run the retail operations module (sales, purchases, expenses, deposits). */
export const RETAIL_ACTIVITY_TYPES = [
  "GROCERY", "CLOTHING_RETAIL", "FABRIC_RETAIL", "TAILORING_FABRIC_RETAIL", "TAILORING",
  "TOBACCO_SHISHA", "MOBILE_REPAIR_ACCESSORIES", "BARBER_SALON", "GIFTS_RETAIL",
] as const satisfies readonly CompanyType[];

export function isRetailActivity(type: string | null | undefined): boolean {
  return !!type && (RETAIL_ACTIVITY_TYPES as readonly string[]).includes(type);
}

/** Activities that carry no stock: purchases are expensed. */
export function isStocklessActivity(type: string | null | undefined): boolean {
  return type === "BARBER_SALON";
}

/** Account codes the retail journal entries use for an activity. */
export function retailCodesFor(type: string): { inventory: string; revenue: string } {
  if (type === "CLOTHING_RETAIL") return { inventory: "1061", revenue: "4053" };
  if (type === "FABRIC_RETAIL" || type === "TAILORING_FABRIC_RETAIL") return { inventory: "1062", revenue: "4054" };
  if (type === "TAILORING") return { inventory: "1063", revenue: "4055" };
  if (type === "TOBACCO_SHISHA") return { inventory: "1066", revenue: "4056" };
  if (type === "MOBILE_REPAIR_ACCESSORIES") return { inventory: "1067", revenue: "4057" };
  // Salons carry no stock: purchases are expensed to 5109 instead of an inventory account.
  if (type === "BARBER_SALON") return { inventory: "5109", revenue: "4058" };
  if (type === "GIFTS_RETAIL") return { inventory: "1069", revenue: "4059" };
  return { inventory: "1060", revenue: "4050" };
}

export type RetailBranch = { id: string; nameAr: string; activityType: string };

/** Active branches of a company that run a retail activity of their own. */
export async function retailBranches(companyId: string): Promise<RetailBranch[]> {
  // A branch without its own activity works under the company's activity (e.g. grocery
  // branches of a grocery company), so it counts when the company itself is retail.
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { type: true } });
  const companyRetail = isRetailActivity(company?.type);
  const rows = await prisma.branch.findMany({
    where: { companyId, isActive: true, OR: [{ activityType: { in: [...RETAIL_ACTIVITY_TYPES] } }, ...(companyRetail ? [{ activityType: null }] : [])] },
    select: { id: true, nameAr: true, activityType: true },
    orderBy: [{ sortOrder: "asc" }, { nameAr: "asc" }],
  });
  return rows.map((b) => ({ id: b.id, nameAr: b.nameAr, activityType: (b.activityType as string | null) ?? (company!.type as string) }));
}

/**
 * Retail operations are enabled for a company whose own type is retail, or that has at least
 * one active branch with a retail activity (e.g. a trading company with salon and tailor branches).
 */
export async function retailEnabledCompany(companyId: string) {
  const company = await prisma.company.findFirst({ where: { id: companyId, isActive: true }, select: { id: true, type: true } });
  if (!company) return null;
  if (isRetailActivity(company.type)) return company;
  const branch = await prisma.branch.findFirst({ where: { companyId, isActive: true, activityType: { in: [...RETAIL_ACTIVITY_TYPES] } }, select: { id: true } });
  return branch ? company : null;
}

/**
 * The activity an operation is booked under: the branch's own activity when it has one,
 * otherwise the company's type. Returns null when the branch is not part of this company.
 */
export async function resolveRetailActivity(companyId: string, branchId: string | null) {
  const company = await prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { type: true } });
  if (!branchId) return { activity: company.type as string, branch: null as RetailBranch | null };
  const branch = await prisma.branch.findFirst({ where: { id: branchId, companyId }, select: { id: true, nameAr: true, activityType: true } });
  if (!branch) return null;
  const activity = (branch.activityType as string | null) ?? (company.type as string);
  return { activity, branch: { id: branch.id, nameAr: branch.nameAr, activityType: activity } };
}

/** Adds the chart accounts an activity needs (only missing codes), so a branch of another
 * activity can post inside its company. Existing accounts are never changed. */
export async function ensureActivityAccounts(tx: Prisma.TransactionClient, companyId: string, activity: string) {
  const template = companyChartTemplate(activity as CompanyType);
  const existing = await tx.chartOfAccount.findMany({ where: { companyId }, select: { id: true, code: true } });
  const ids = new Map(existing.map((a) => [a.code, a.id]));
  let created = 0;
  for (const { parentCode, ...account } of template) {
    if (ids.has(account.code)) continue;
    const parentId = parentCode ? ids.get(parentCode) : undefined;
    if (parentCode && !parentId) continue;
    const row = await tx.chartOfAccount.create({ data: { ...account, companyId, parentId }, select: { id: true } });
    ids.set(account.code, row.id);
    created++;
  }
  return created;
}
