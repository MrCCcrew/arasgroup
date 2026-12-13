import { prisma } from "@/lib/db";

export type WorkforceUnit = { key: string; name: string; kind: "MAIN" | "BRANCH" | "SUB_COMPANY"; count: number };
export type Workforce = {
  total: number;
  main: number;
  branches: number;
  /** Residency on a cancelled sub-license of the company or of a sub-company. */
  cancelled: number;
  /** Residency on a license of a company outside this company and its sub-companies. */
  outside: number;
  branchUnits: number;
  units: WorkforceUnit[];
};

/**
 * Where a company's people sit, by residency (the license that sponsors them):
 * - the main company: residency on one of its own main licenses;
 * - its branches: residency on one of its sub-licenses (its branches), or on a license of one of
 *   its sub-companies (e.g. Bergen -> Jawharat Bergen, Nahr Beirut, Bergen car wash).
 * Covers the active employees of the company and of its sub-companies. Someone with no residency
 * recorded counts where they work (their branch, or their sub-company).
 */
export async function companyWorkforce(companyId: string): Promise<Workforce> {
  const [branches, children] = await Promise.all([
    prisma.branch.findMany({ where: { companyId, isActive: true }, select: { id: true, nameAr: true } }),
    prisma.company.findMany({ where: { parentCompanyId: companyId, isActive: true }, select: { id: true, nameAr: true } }),
  ]);
  const family = new Set([companyId, ...children.map((c) => c.id)]);
  const employees = await prisma.employee.findMany({
    where: { companyId: { in: [...family] }, isActive: true, isDeleted: false },
    select: {
      companyId: true, branchId: true,
      residencyLicense: { select: { id: true, companyId: true, isMainLicense: true, status: true, commercialNameAr: true, branchId: true } },
    },
  });

  const units = new Map<string, WorkforceUnit>();
  const add = (key: string, name: string, kind: WorkforceUnit["kind"]) => {
    const u = units.get(key) ?? { key, name, kind, count: 0 };
    u.count++; units.set(key, u);
  };
  const branchName = new Map(branches.map((b) => [b.id, b.nameAr]));
  const childName = new Map(children.map((c) => [c.id, c.nameAr]));
  let cancelled = 0, outside = 0;
  for (const e of employees) {
    const lic = e.residencyLicense;
    if (lic) {
      if (!family.has(lic.companyId)) { outside++; continue; }
      if (lic.status === "CANCELLED" && !(lic.companyId === companyId && lic.isMainLicense)) { cancelled++; continue; }
      if (lic.companyId === companyId) {
        if (lic.isMainLicense) add("main", "الشركة الرئيسية", "MAIN");
        else add(`l:${lic.id}`, (lic.branchId && branchName.get(lic.branchId)) || lic.commercialNameAr, "BRANCH");
      } else add(`c:${lic.companyId}`, childName.get(lic.companyId) ?? lic.commercialNameAr, "SUB_COMPANY");
      continue;
    }
    // No residency recorded: where they work.
    if (e.companyId !== companyId) add(`c:${e.companyId}`, childName.get(e.companyId) ?? "", "SUB_COMPANY");
    else if (e.branchId && branchName.has(e.branchId)) add(`b:${e.branchId}`, branchName.get(e.branchId)!, "BRANCH");
    else add("main", "الشركة الرئيسية", "MAIN");
  }

  // Merge a branch counted both by its sub-license and by "no residency, on the branch" under one name.
  const merged = new Map<string, WorkforceUnit>();
  for (const u of units.values()) {
    const key = u.kind === "MAIN" ? "main" : `${u.kind}:${u.name}`;
    const m = merged.get(key);
    if (m) m.count += u.count; else merged.set(key, { ...u, key });
  }
  const list = [...merged.values()].sort((a, b) => (a.kind === "MAIN" ? -1 : b.kind === "MAIN" ? 1 : b.count - a.count));
  const main = list.find((u) => u.kind === "MAIN")?.count ?? 0;
  return {
    total: employees.length,
    main,
    branches: list.filter((u) => u.kind !== "MAIN").reduce((t, u) => t + u.count, 0),
    cancelled, outside,
    branchUnits: branches.length + children.length,
    units: list,
  };
}
