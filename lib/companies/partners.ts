import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

const FOREIGN_LIMIT = 49;
export const NATIONALITY_LABELS: Record<string, string> = { KW: "كويتي", GCC: "خليجي", OTHER: "غير كويتي" };
export const partnerMark = (civilId: string) => `PARTNER:${civilId}`;
type PartnerInput = { nameAr: string; civilId: string | null; sharePercent: Prisma.Decimal.Value; nationality: string | null };

/** What still stands between the recorded partners and a contract that profits may be shared on. */
export function partnershipProblems(contract: { contractDate: Date | null; fileUrl: string | null; partners: PartnerInput[] } | null) {
  if (!contract?.partners.length) return ["الشركاء ونسبهم مش مسجلين في عقد التأسيس"];
  const { partners } = contract; const problems: string[] = [];
  const total = partners.reduce((sum, p) => sum.add(p.sharePercent), new Prisma.Decimal(0));
  if (!total.equals(100)) problems.push(`مجموع النسب ${total}% ولازم يبقى 100%`);
  if (partners.some((p) => !(Number(p.sharePercent) > 0))) problems.push("فيه شريك من غير نسبة");
  const ids = partners.map((p) => p.civilId?.trim() ?? "");
  if (ids.some((id) => !/^\d{12}$/.test(id))) problems.push("فيه شريك رقمه المدني ناقص أو مش 12 رقم");
  if (new Set(ids.filter(Boolean)).size !== ids.filter(Boolean).length) problems.push("فيه رقم مدني متكرر");
  if (partners.some((p) => !p.nationality)) problems.push("فيه شريك جنسيته مش محددة");
  const foreign = partners.filter((p) => p.nationality === "OTHER").reduce((sum, p) => sum.add(p.sharePercent), new Prisma.Decimal(0));
  if (foreign.gt(FOREIGN_LIMIT)) problems.push(`نسبة غير الكويتيين ${foreign}% وده أعلى من ${FOREIGN_LIMIT}%. راجع المحامي`);
  if (!contract.contractDate) problems.push("تاريخ العقد مش مكتوب");
  if (!contract.fileUrl) problems.push("صورة العقد مش مرفوعة");
  return problems;
}

/** Partners come from one place only: the active establishment contract on the company's main license. */
export async function companyPartnership(companyId: string) {
  const licenses = await prisma.license.findMany({ where: { companyId, isMainLicense: true, status: "ACTIVE" }, select: { id: true, licenseNumber: true, commercialNameAr: true, capital: true, establishmentContracts: { where: { isActive: true }, orderBy: { version: "desc" }, take: 1, include: { partners: { orderBy: { sortOrder: "asc" } } } } }, orderBy: { createdAt: "asc" } });
  const license = licenses[0] ?? null; const contract = license?.establishmentContracts[0] ?? null;
  const problems = !license ? ["مفيش ترخيص رئيسي ساري على الشركة"] : partnershipProblems(contract);
  if (licenses.length > 1) problems.push(`على الشركة ${licenses.length} تراخيص رئيسية سارية، ولازم واحد بس`);
  return { license, contract, problems };
}

/** One current account per partner under equity, found again by Civil ID when the contract is renewed. */
export async function ensurePartnerAccounts(companyId: string) {
  const { contract } = await companyPartnership(companyId);
  const partners = (contract?.partners ?? []).filter((p) => /^\d{12}$/.test(p.civilId?.trim() ?? ""));
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${companyId} FOR UPDATE`;
    const parent = await tx.chartOfAccount.findFirst({ where: { companyId, code: "3" }, select: { id: true } });
    if (!parent) throw new Error("دليل الحسابات ناقص حساب حقوق الملكية (3)");
    const existing = await tx.chartOfAccount.findMany({ where: { companyId, code: { startsWith: "303" } }, select: { code: true, notes: true } });
    const codes = new Set(existing.map((a) => a.code)); const marks = new Set(existing.map((a) => a.notes)); let created = 0, next = 1;
    for (const partner of partners) {
      const mark = partnerMark(partner.civilId!.trim()); if (marks.has(mark)) continue;
      while (codes.has(`3030-${String(next).padStart(2, "0")}`)) next++;
      const code = `3030-${String(next).padStart(2, "0")}`; codes.add(code); marks.add(mark); created++;
      await tx.chartOfAccount.create({ data: { companyId, code, nameAr: `جاري الشريك: ${partner.nameAr}`, type: "EQUITY", level: 2, normalBalance: "CREDIT", parentId: parent.id, notes: mark } });
    }
    return created;
  });
}
