/**
 * Two kinds of accounts:
 * - MANAGEMENT: staff who run the group from the dashboard (Abdulfattah Rashed group office).
 * - COMPANY: accounts created from inside a company or branch for its own staff
 *   (drivers, car-wash workers, shop/salon operations employees, contracting site staff,
 *   owner-managed partners). They only see their own portal or company.
 */
export type AccountKind = "MANAGEMENT" | "COMPANY";

export const COMPANY_ACCOUNT_ROLES = ["GROCERY_EMPLOYEE", "CONTRACTING_SITE_EMPLOYEE"] as const;

type KindInput = {
  accountType: string;
  isSuperAdmin?: boolean;
  hasGlobalGroupAccess?: boolean;
  groupAccess?: unknown[];
  roles?: { companyId?: string | null; role?: { name?: string | null } | null }[];
  companyAccess?: { companyId: string }[];
};

export function accountKind(user: KindInput): AccountKind {
  if (user.accountType !== "ADMIN") return "COMPANY";
  if (user.isSuperAdmin || user.hasGlobalGroupAccess || (user.groupAccess?.length ?? 0) > 0) return "MANAGEMENT";
  const roles = user.roles ?? [];
  const roleNames = roles.map((r) => r.role?.name ?? "");
  if (roleNames.length && roleNames.every((n) => (COMPANY_ACCOUNT_ROLES as readonly string[]).includes(n))) return "COMPANY";
  // A group-level role (no company on it) means the person works for the group office.
  if (roles.some((r) => !r.companyId)) return "MANAGEMENT";
  // Otherwise: tied to a single company only -> that company's own staff account.
  const companies = new Set([...(user.companyAccess ?? []).map((c) => c.companyId), ...roles.map((r) => r.companyId).filter(Boolean)]);
  return companies.size <= 1 ? "COMPANY" : "MANAGEMENT";
}

export const ACCOUNT_TYPE_LABELS_AR: Record<string, string> = {
  DRIVER: "سائق",
  CAR_WASH_WORKER: "عامل غسيل",
  GROCERY_EMPLOYEE: "موظف عمليات محل / فرع",
  OWNER_MANAGED_PARTNER: "شريك (شركة يديرها المالك)",
  CONTRACTING_SITE_EMPLOYEE: "موظف موقع مقاولات",
  ADMIN: "مستخدم",
};

export function companyAccountLabel(user: KindInput): string {
  if (user.accountType === "ADMIN" && (user.roles ?? []).some((r) => r.role?.name === "CONTRACTING_SITE_EMPLOYEE")) return ACCOUNT_TYPE_LABELS_AR.CONTRACTING_SITE_EMPLOYEE;
  if (user.accountType === "ADMIN") return "مستخدم على شركة واحدة";
  return ACCOUNT_TYPE_LABELS_AR[user.accountType] ?? user.accountType;
}

/**
 * Where a contracting site account should land: its upload page. Null for anyone else
 * (any other role, or more than one company).
 */
export function contractingSiteHome(user: { accountType?: string; roles?: { name?: string | null; companyId?: string | null }[] }): string | null {
  const roles = user.roles ?? [];
  if (!roles.length || !roles.every((r) => r.name === "CONTRACTING_SITE_EMPLOYEE")) return null;
  const companies = [...new Set(roles.map((r) => r.companyId).filter(Boolean))];
  return companies.length === 1 ? `/dashboard/companies/${companies[0]}/contracting/submissions` : null;
}
