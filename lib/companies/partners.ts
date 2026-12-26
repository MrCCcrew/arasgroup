import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

const FOREIGN_LIMIT = 49;
/** Share from which a person is a beneficial owner (Ministerial decision 4/2023). */
export const BENEFICIAL_SHARE = 25;
export const NATIONALITY_LABELS: Record<string, string> = { KW: "كويتي", GCC: "خليجي", OTHER: "غير كويتي" };
type Partner = { nameAr: string; civilId: string | null; sharePercent: Prisma.Decimal.Value; nationality: string | null; partnerCompanyId: string | null; isDirector?: boolean };
type Contract<P extends Partner = Partner> = { contractDate: Date | null; fileUrl: string | null; partners: P[] } | null;
const inGroup = (p: Partner) => !!p.partnerCompanyId && p.partnerCompanyId !== "EXTERNAL";
const idOf = (p: Partner) => (inGroup(p) ? p.partnerCompanyId! : p.civilId?.trim() ?? "");
const identified = (p: Partner) => (p.partnerCompanyId ? !!idOf(p) : /^\d{12}$/.test(idOf(p)));
/** Marks a partner's current account, so a renewed contract finds the same one. Null = not identified yet. */
export const partnerMark = (p: Partner) => (identified(p) ? `PARTNER:${p.partnerCompanyId ? "CO:" : ""}${idOf(p)}` : null);
export const investmentMark = (companyId: string) => `INVESTMENT:${companyId}`;

/** What still stands between the recorded partners and a contract that profits may be shared on. */
export function partnershipProblems(contract: Contract, managerName?: string | null) {
  if (!contract?.partners.length) return ["الشركاء ونسبهم مش مسجلين في عقد التأسيس"];
  const { partners } = contract; const problems: string[] = []; const people = partners.filter((p) => !p.partnerCompanyId);
  const total = partners.reduce((sum, p) => sum.add(p.sharePercent), new Prisma.Decimal(0));
  if (!total.equals(100)) problems.push(`مجموع النسب ${total}% ولازم يبقى 100%`);
  if (partners.some((p) => !(Number(p.sharePercent) > 0))) problems.push("فيه شريك من غير نسبة");
  if (people.some((p) => !identified(p))) problems.push("فيه شريك رقمه المدني ناقص أو مش 12 رقم");
  if (partners.some((p) => p.partnerCompanyId && !identified(p))) problems.push("فيه شركة شريكة من غير رقم سجل تجاري");
  const ids = partners.map(partnerMark).filter(Boolean); if (new Set(ids).size !== ids.length) problems.push("فيه شريك متسجل مرتين");
  if (partners.some((p) => !inGroup(p) && !p.nationality)) problems.push("فيه شريك جنسيته مش محددة");
  const foreign = partners.filter((p) => p.nationality === "OTHER").reduce((sum, p) => sum.add(p.sharePercent), new Prisma.Decimal(0));
  if (foreign.gt(FOREIGN_LIMIT)) problems.push(`نسبة غير الكويتيين ${foreign}% وده أعلى من ${FOREIGN_LIMIT}%. راجع المحامي`);
  if (!partners.some((p) => p.isDirector) && !managerName?.trim()) problems.push("المدير مش محدد: علّم على الشريك المدير، أو اكتب اسم المدير في الترخيص");
  if (!contract.contractDate) problems.push("تاريخ العقد مش مكتوب");
  if (!contract.fileUrl) problems.push("صورة العقد مش مرفوعة");
  return problems;
}

const partnershipSelect = { id: true, companyId: true, licenseNumber: true, commercialNameAr: true, capital: true, managerName: true, establishmentContracts: { where: { isActive: true }, orderBy: { version: "desc" }, take: 1, include: { partners: { orderBy: { sortOrder: "asc" } } } } } satisfies Prisma.LicenseSelect;
const mainLicenses = (companyId?: string) => prisma.license.findMany({ where: { ...(companyId ? { companyId } : { company: { isActive: true } }), isMainLicense: true, status: "ACTIVE" }, select: partnershipSelect, orderBy: { createdAt: "asc" } });

/** Partners come from one place only: the active establishment contract on the company's main license. */
export async function companyPartnership(companyId: string) {
  const licenses = await mainLicenses(companyId);
  const license = licenses[0] ?? null; const contract = license?.establishmentContracts[0] ?? null;
  const problems = !license ? ["مفيش ترخيص رئيسي ساري على الشركة"] : partnershipProblems(contract, license.managerName);
  if (licenses.length > 1) problems.push(`على الشركة ${licenses.length} تراخيص رئيسية سارية، ولازم واحد بس`);
  return { license, contract, problems };
}

export type Owner = { key: string; nameAr: string; nationality: string | null; percent: number; through: string[] };
/** Follows company partners down to the people behind them: 60% of a company that owns 50% here is 30% here. */
export function ultimateOwners(companyId: string, partnersOf: Map<string, Partner[]>, nameOf: Map<string, string>) {
  const owners = new Map<string, { owner: Owner; share: Prisma.Decimal }>(); const gaps = new Set<string>();
  const walk = (id: string, share: Prisma.Decimal, path: string[]) => {
    for (const p of partnersOf.get(id) ?? []) {
      const part = share.mul(p.sharePercent).div(100);
      if (inGroup(p)) {
        const next = p.partnerCompanyId!; const name = nameOf.get(next) ?? p.nameAr;
        if (path.includes(next)) gaps.add(`ملكية دائرية: ${name} رجعت تملك في نفسها`);
        else if (!partnersOf.get(next)?.length) gaps.add(`شركاء ${name} لسه مش مسجلين، فالملكية النهائية ناقصة`);
        else walk(next, part, [...path, next]);
        continue;
      }
      if (p.partnerCompanyId) gaps.add(`${p.nameAr} شركة خارج المجموعة، والملاك وراها مش معروفين للنظام`);
      const key = `${p.partnerCompanyId ? "CO:" : ""}${idOf(p) || p.nameAr}`; const via = path.slice(1).map((step) => nameOf.get(step) ?? step);
      const entry = owners.get(key) ?? { owner: { key, nameAr: p.nameAr, nationality: p.nationality, percent: 0, through: [] }, share: new Prisma.Decimal(0) };
      entry.share = entry.share.add(part); entry.owner.percent = entry.share.toDecimalPlaces(2).toNumber();
      for (const step of via) if (!entry.owner.through.includes(step)) entry.owner.through.push(step);
      owners.set(key, entry);
    }
  };
  walk(companyId, new Prisma.Decimal(100), [companyId]);
  return { owners: [...owners.values()].map((e) => e.owner).sort((a, b) => b.percent - a.percent), gaps: [...gaps] };
}

/** The final owners of a company, and the companies it is itself a partner in. */
export async function companyOwnership(companyId: string) {
  const [licenses, companies] = await Promise.all([mainLicenses(), prisma.company.findMany({ select: { id: true, nameAr: true } })]);
  const partnersOf = new Map<string, Partner[]>(); for (const l of licenses) if (!partnersOf.has(l.companyId)) partnersOf.set(l.companyId, l.establishmentContracts[0]?.partners ?? []);
  const nameOf = new Map(companies.map((c) => [c.id, c.nameAr]));
  const holdings = [...partnersOf].flatMap(([id, partners]) => partners.filter((p) => p.partnerCompanyId === companyId).map((p) => ({ companyId: id, nameAr: nameOf.get(id) ?? "", percent: Number(p.sharePercent) })));
  return { ...ultimateOwners(companyId, partnersOf, nameOf), holdings };
}

/** Opens the missing accounts: a current account per partner, and an investment account per company it owns a share of. */
export async function ensurePartnerAccounts(companyId: string) {
  const [{ contract }, { holdings }] = await Promise.all([companyPartnership(companyId), companyOwnership(companyId)]);
  const wanted = [
    ...(contract?.partners ?? []).flatMap((p) => { const mark = partnerMark(p); return mark ? [{ mark, prefix: "3030", parent: "3", type: "EQUITY" as const, normalBalance: "CREDIT" as const, nameAr: `جاري الشريك: ${p.nameAr}` }] : []; }),
    ...holdings.map((h) => ({ mark: investmentMark(h.companyId), prefix: "1300", parent: "1", type: "ASSET" as const, normalBalance: "DEBIT" as const, nameAr: `استثمار في: ${h.nameAr}` })),
  ];
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${companyId} FOR UPDATE`;
    const existing = await tx.chartOfAccount.findMany({ where: { companyId }, select: { id: true, code: true, notes: true } });
    const byCode = new Map(existing.map((a) => [a.code, a.id])); const marks = new Set(existing.map((a) => a.notes)); let created = 0;
    for (const { mark, prefix, parent, ...account } of wanted) {
      if (marks.has(mark)) continue;
      const parentId = byCode.get(parent); if (!parentId) throw new Error(`دليل الحسابات ناقص الحساب الرئيسي ${parent}`);
      let n = 1; const code = () => `${prefix}-${String(n).padStart(2, "0")}`; while (byCode.has(code())) n++;
      const row = await tx.chartOfAccount.create({ data: { companyId, code: code(), level: 2, parentId, notes: mark, ...account } }); byCode.set(row.code, row.id); marks.add(mark); created++;
    }
    return created;
  });
}
