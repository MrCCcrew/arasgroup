/**
 * Two kinds of accounts:
 * - MANAGEMENT: staff who run the group from the dashboard (Abdulfattah Rashed group office).
 * - COMPANY: accounts created from inside a company or branch for its own staff
 *   (drivers, car-wash workers, shop/salon operations employees, contracting site staff,
 *   owner-managed partners). They only see their own portal or company.
 */
export type AccountKind = "MANAGEMENT" | "COMPANY";

export const COMPANY_ACCOUNT_ROLES = ["GROCERY_EMPLOYEE", "CONTRACTING_SITE_EMPLOYEE"] as const;

export function accountKind(user: { accountType: string; roles?: { role?: { name?: string | null } | null }[] }): AccountKind {
  if (user.accountType !== "ADMIN") return "COMPANY";
  const roleNames = (user.roles ?? []).map((r) => r.role?.name ?? "");
  if (roleNames.length && roleNames.every((n) => (COMPANY_ACCOUNT_ROLES as readonly string[]).includes(n))) return "COMPANY";
  return "MANAGEMENT";
}

export const ACCOUNT_TYPE_LABELS_AR: Record<string, string> = {
  DRIVER: "سائق",
  CAR_WASH_WORKER: "عامل غسيل",
  GROCERY_EMPLOYEE: "موظف عمليات محل / فرع",
  OWNER_MANAGED_PARTNER: "شريك (شركة يديرها المالك)",
  CONTRACTING_SITE_EMPLOYEE: "موظف موقع مقاولات",
  ADMIN: "مستخدم",
};

export function companyAccountLabel(user: { accountType: string; roles?: { role?: { name?: string | null } | null }[] }): string {
  if (user.accountType === "ADMIN" && (user.roles ?? []).some((r) => r.role?.name === "CONTRACTING_SITE_EMPLOYEE")) return ACCOUNT_TYPE_LABELS_AR.CONTRACTING_SITE_EMPLOYEE;
  return ACCOUNT_TYPE_LABELS_AR[user.accountType] ?? user.accountType;
}
