/**
 * Company restructure (approved plan, Dec 2026).
 *
 *   npx tsx scripts/restructure-companies.ts            -> DRY RUN: changes nothing, writes a report
 *   npx tsx scripts/restructure-companies.ts --apply    -> applies, then writes the report
 *
 * 1. Each ACTIVE main license listed in MAINS that sits inside Al Wadi Al Fiddi becomes its
 *    own company (same name as the license). The license, its sub-licenses and the employees
 *    whose license / residency / work permit is on them move with it. ACTIVE sub-licenses
 *    become branches of the new company. Cancelled sub-licenses move as archive.
 * 2. Al Wadi's own ACTIVE sub-licenses (under 2026/3886) become branches of Al Wadi, each with
 *    its activity type; employees on them are assigned to the branch.
 * 3. The six tailor companies split out earlier are merged back as Al Wadi branches:
 *    employees move into Al Wadi (a person already in Al Wadi is kept once), license copies
 *    that duplicate an Al Wadi license are marked cancelled, and the company is deactivated.
 *    A company that has any accounting or operations data is NOT merged (reported instead).
 *
 * Cancelled main licenses stay in Al Wadi untouched (archive). Accounting history is never
 * moved: old journal entries, salaries and expenses stay in Al Wadi's books.
 * The script is idempotent: running it again skips what is already done.
 */
import fs from "node:fs";
import path from "node:path";
import { PrismaClient, type CompanyType, type Prisma } from "@prisma/client";
import { initializeCompanyChart } from "../lib/accounting/company-chart";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const SOURCE_ID = "co-silver-valley";
const AL_WADI_MAIN = "2026/3886";

const MAINS: { no: string; type: CompanyType }[] = [
  { no: "2004/4310", type: "GENERAL_TRADING" },      // بيرجن العالمية للتجارة العامة
  { no: "2005/5619", type: "CLOTHING_RETAIL" },      // فير ليدي
  { no: "2025/15324", type: "CLOTHING_RETAIL" },     // الطياب سكارف الذهبية
  { no: "2022/20489", type: "TAILORING" },           // اتيلية غزول اسبيشيل
  { no: "2010/213", type: "GIFTS_RETAIL" },          // القلعة سبيشل للهدايا
  { no: "2015/3869", type: "GENERAL_TRADING" },      // المسيلة الأولى للاستيراد والتصدير
  { no: "2007/5277", type: "GENERAL_TRADING" },      // شهد البحرين
  { no: "2024/17504", type: "EDUCATION_SERVICES" },  // كيم بيو انفو
  { no: "2006/5974", type: "TRADING_CONTRACTING" },  // الفا الخصوصية
  { no: "2010/640", type: "CONTRACTING" },           // جست انتريورز
  { no: "2022/11136", type: "CONTRACTING" },         // أمواج
  { no: "2022/12151", type: "CONTRACTING" },         // مباني العالمية
  { no: "2026/17029", type: "CONTRACTING" },         // مجموعة الهاني الدولية
  { no: "2025/5619", type: "CONTRACTING" },          // ايبكس كرييتيف
  { no: "2018/7394", type: "CONTRACTING" },          // الفادي جروب
];

/** Activity of each Al Wadi sub-license that becomes an Al Wadi branch. */
const AL_WADI_BRANCH_ACTIVITY: Record<string, CompanyType> = {
  "2026/3953": "TAILORING",                // خياط الاوحد العربي
  "2026/3956": "TAILORING",                // خياط الجدي المشتركه
  "2026/3948": "TAILORING",                // خياط الرجل فينوس
  "2026/3949": "TAILORING_FABRIC_RETAIL",  // خياط لسيانو لأقمشة الرجال
  "2026/3954": "TAILORING",                // خياط لسيانو المشتركه
  "2026/3961": "TAILORING",                // خياط فكره الموضه للسيدات
  "2026/3962": "BARBER_SALON",             // سي ار سفن لحلاقه الرجال
  "2026/3955": "BARBER_SALON",             // صالون الوادى الفضى للرجال
  "2026/3952": "BARBER_SALON",             // صالون الوادى الفضى للرجال
  "2026/3950": "CLOTHING_RETAIL",          // الديره الكبيره للملابس الجاهزه
  "2026/6618": "GIFTS_RETAIL",             // روز جولد للهدايا والكماليات
  "2026/21167": "TAILORING",               // فكرة الموضة (ترخيص جديد اتنقل من شركتها، على نفس الفرع)
};

/** Tailor companies split out earlier -> the Al Wadi sub-license they merge back into. */
const MERGE_BACK: { companyName: string; intoLicense: string }[] = [
  { companyName: "خياط الاوحد العربي للرجال", intoLicense: "2026/3953" },
  { companyName: "خياط الجدي المشتركه للرجال", intoLicense: "2026/3956" },
  { companyName: "خياط الرجل فينوس للرجال", intoLicense: "2026/3948" },
  { companyName: "خياط لسيانو لأقمشة الرجال", intoLicense: "2026/3949" },
  { companyName: "خياط لسيانو المشتركه للرجال", intoLicense: "2026/3954" },
  { companyName: "خياط فكره الموضه للسيدات", intoLicense: "2026/3961" },
];

const report: string[] = [];
const warn: string[] = [];
const log = (s: string) => { report.push(s); console.log(s); };
const MERGED_NOTE = "[دمج ديسمبر 2026: نسخة مكررة — المرجع في شركة الوادي الفضي]";

type Tx = Prisma.TransactionClient;

/** Employees whose license, residency or work permit is on one of the given licenses. */
async function employeesOn(tx: Tx, companyId: string, licenseIds: string[]) {
  if (!licenseIds.length) return [];
  return tx.employee.findMany({
    where: { companyId, isDeleted: false, OR: [{ licenseId: { in: licenseIds } }, { residencyLicenseId: { in: licenseIds } }, { workPermitLicenseId: { in: licenseIds } }] },
    select: { id: true, nameAr: true, civilId: true, clientGeneratedId: true, branchId: true, licenseId: true, residencyLicenseId: true, workPermitLicenseId: true, employmentStatus: true,
      _count: { select: { salaryItems: true, salaryPayments: true, employeeAdvances: true, expenses: true, assetCustodies: true } }, user: { select: { id: true } } },
  });
}

type NamedLicense = { id: string; licenseNumber: string; commercialNameAr: string; ownerOrInvestorNameAr?: string | null; managerName?: string | null };
/** Branch names for a set of licenses: the commercial name; when two share it, the responsible
 * person (owner/investor, else manager) tells them apart, or the license number if that does not. */
function branchNames(subs: NamedLicense[]) {
  const byName = new Map<string, NamedLicense[]>();
  for (const s of subs) byName.set(s.commercialNameAr.trim(), [...(byName.get(s.commercialNameAr.trim()) ?? []), s]);
  const out = new Map<string, string>();
  for (const [name, group] of byName) {
    if (group.length === 1) { out.set(group[0].id, name); continue; }
    const who = (s: NamedLicense) => (s.ownerOrInvestorNameAr || s.managerName || "").trim();
    const counts = new Map<string, number>();
    for (const s of group) counts.set(who(s), (counts.get(who(s)) ?? 0) + 1);
    for (const s of group) out.set(s.id, who(s) && counts.get(who(s)) === 1 ? `${name} — ${who(s)}` : `${name} (${s.licenseNumber})`);
  }
  return out;
}

/** Renames a branch only when it still carries a name this script gave it (commercial name, or
 * commercial name + license number); a name someone typed by hand is kept. */
async function renameIfAuto(tx: Tx, branchId: string, lic: { licenseNumber: string; commercialNameAr: string }, name: string) {
  const current = (await tx.branch.findUnique({ where: { id: branchId }, select: { nameAr: true } }))?.nameAr ?? "";
  const base = lic.commercialNameAr.trim();
  const auto = current === base || current === `${base} (${lic.licenseNumber})`;
  if (auto && current !== name) { log(`  ↳ اسم الفرع: "${current}" ← "${name}"`); return { nameAr: name }; }
  return {};
}

async function ensureBranch(tx: Tx, companyId: string, lic: { id: string; licenseNumber: string; commercialNameAr: string; investorId: string | null; branchId: string | null }, name: string, activityType: CompanyType | null) {
  if (lic.branchId) {
    const b = await tx.branch.findUnique({ where: { id: lic.branchId }, select: { id: true, companyId: true } });
    if (b && b.companyId === companyId) {
      if (APPLY) await tx.branch.update({ where: { id: b.id }, data: { activityType, ...(await renameIfAuto(tx, b.id, lic, name)) } });
      return { id: b.id, created: false };
    }
  }
  const linked = await tx.branch.findFirst({ where: { companyId, mainLicenseId: lic.id }, select: { id: true } });
  if (linked) {
    if (APPLY) {
      await tx.branch.update({ where: { id: linked.id }, data: { activityType, ...(await renameIfAuto(tx, linked.id, lic, name)) } });
      await tx.license.update({ where: { id: lic.id }, data: { branchId: linked.id } });
    }
    return { id: linked.id, created: false };
  }
  if (!APPLY) return { id: `(new branch: ${name})`, created: true };
  const b = await tx.branch.create({ data: { companyId, nameAr: name, ownershipType: lic.investorId ? "INVESTOR_BRANCH" : "OWNER_BRANCH", investorId: lic.investorId, mainLicenseId: lic.id, activityType } });
  await tx.license.update({ where: { id: lic.id }, data: { branchId: b.id } });
  return { id: b.id, created: true };
}

async function moveNotifications(tx: Tx, toCompanyId: string, employeeIds: string[], licenseIds: string[]) {
  if (!APPLY || (!employeeIds.length && !licenseIds.length)) return;
  await tx.notification.updateMany({ where: { OR: [{ employeeId: { in: employeeIds } }, { licenseId: { in: licenseIds } }] }, data: { companyId: toCompanyId, branchId: null } });
}

// ---------------------------------------------------------------- 1) mains -> companies
async function extractMain(source: { id: string; groupId: string }, spec: { no: string; type: CompanyType }) {
  await prisma.$transaction(async (tx) => {
    const lic = await tx.license.findFirst({ where: { licenseNumber: spec.no, isMainLicense: true, OR: [{ companyId: source.id }, { company: { mainLicenseNumber: spec.no } }] } });
    if (!lic) { warn.push(`⚠️ الترخيص ${spec.no} مش موجود — اتخطّى`); return; }
    if (lic.companyId !== source.id) { log(`✓ ${spec.no} ${lic.commercialNameAr}: اتنقل قبل كده — تخطّي`); return; }
    if (lic.status !== "ACTIVE") { warn.push(`⚠️ ${spec.no} حالته ${lic.status} مش ساري — اتخطّى`); return; }

    const subs = await tx.license.findMany({ where: { mainLicenseId: lic.id, companyId: source.id }, orderBy: { licenseNumber: "asc" } });
    const allLicenseIds = [lic.id, ...subs.map((s) => s.id)];
    const emps = await employeesOn(tx, source.id, allLicenseIds);
    const name = lic.commercialNameAr.trim();

    log(`\n## ${name} — ترخيص ${spec.no} → شركة جديدة (${spec.type})`);
    let companyId = "(new company)";
    if (APPLY) {
      const created = await tx.company.create({ data: { groupId: source.groupId, nameAr: name, nameEn: lic.commercialNameEn, type: spec.type, ownershipType: lic.investorId ? "INVESTOR_COMPANY" : "OWNER_COMPANY", investorId: lic.investorId, mainLicenseNumber: lic.licenseNumber, unifiedEntityNumber: lic.unifiedEntityNumber, commercialReg: lic.commercialRegNo, isMainLicenseEntity: true } });
      companyId = created.id;
      await initializeCompanyChart(tx, companyId, spec.type);
      if (lic.investorId) await tx.company.update({ where: { id: companyId }, data: { investors: { connect: { id: lic.investorId } } } });
      await tx.license.update({ where: { id: lic.id }, data: { companyId, branchId: null } });
      await tx.license.updateMany({ where: { id: { in: subs.map((s) => s.id) } }, data: { companyId, branchId: null } });
    }
    const activeSubs = subs.filter((s) => s.status === "ACTIVE");
    const names = branchNames(activeSubs);
    const branchOfLicense = new Map<string, string>();
    for (const s of activeSubs) {
      const bName = names.get(s.id)!;
      const b = await ensureBranch(tx, companyId, { ...s, branchId: null }, bName, null);
      branchOfLicense.set(s.id, b.id);
      log(`- فرع: ${bName} (ترخيص ${s.licenseNumber})`);
    }
    for (const s of subs.filter((x) => x.status !== "ACTIVE")) log(`- ترخيص فرعي أرشيف (${s.status}): ${s.licenseNumber} ${s.commercialNameAr}`);

    for (const e of emps) {
      const branchId = [e.licenseId, e.residencyLicenseId, e.workPermitLicenseId].map((id) => (id ? branchOfLicense.get(id) : undefined)).find(Boolean) ?? null;
      const history = Object.entries(e._count).filter(([, n]) => n > 0).map(([k, n]) => `${k}:${n}`).join(" ");
      log(`- موظف: ${e.nameAr}${branchId ? " (على فرع)" : ""}${history ? ` — سجلات قديمة تفضل في دفاتر الوادي الفضي: ${history}` : ""}${e.user ? " — له حساب دخول" : ""}`);
      if (APPLY) await tx.employee.update({ where: { id: e.id }, data: { companyId, branchId } });
    }
    await moveNotifications(tx, companyId, emps.map((e) => e.id), allLicenseIds);
    log(`= ${subs.length} ترخيص فرعي، ${activeSubs.length} فرع، ${emps.length} موظف`);
  }, { timeout: 120000, maxWait: 20000 });
}

// ---------------------------------------------------------------- 2) Al Wadi sub-licenses -> branches
async function alWadiBranches(source: { id: string }) {
  const result = new Map<string, string>(); // license number -> branch id
  await prisma.$transaction(async (tx) => {
    const main = await tx.license.findFirst({ where: { companyId: source.id, licenseNumber: AL_WADI_MAIN, isMainLicense: true } });
    if (!main) { warn.push(`⚠️ ترخيص الوادي الفضي الرئيسي ${AL_WADI_MAIN} مش موجود`); return; }
    const subs = await tx.license.findMany({ where: { companyId: source.id, mainLicenseId: main.id, status: "ACTIVE" }, orderBy: { licenseNumber: "asc" } });
    const names = branchNames(subs);
    log(`\n## شركة الوادي الفضي — الفروع`);
    for (const s of subs) {
      const activity = AL_WADI_BRANCH_ACTIVITY[s.licenseNumber];
      if (!activity) { warn.push(`⚠️ فرع الوادي الفضي ${s.licenseNumber} ${s.commercialNameAr} مش في قايمة الأنشطة — اتخطّى`); continue; }
      const bName = names.get(s.id)!;
      const b = await ensureBranch(tx, source.id, s, bName, activity);
      result.set(s.licenseNumber, b.id);
      const emps = await employeesOn(tx, source.id, [s.id]);
      log(`- فرع ${b.created ? "جديد" : "موجود"}: ${bName} (${activity}) — ${emps.length} موظف`);
      if (APPLY && emps.length) await tx.employee.updateMany({ where: { id: { in: emps.map((e) => e.id) } }, data: { branchId: b.id } });
    }
  }, { timeout: 120000, maxWait: 20000 });
  return result;
}

// ---------------------------------------------------------------- 3) tailor companies -> Al Wadi branches
async function mergeBack(source: { id: string }, branchByLicense: Map<string, string>) {
  for (const m of MERGE_BACK) {
    // The same name can exist more than once (an older disabled copy and an active one): handle all.
    const matches = await prisma.company.findMany({ where: { nameAr: m.companyName, id: { not: source.id } }, select: { id: true }, orderBy: { createdAt: "asc" } });
    if (!matches.length) { warn.push(`⚠️ شركة "${m.companyName}" مش موجودة — اتخطّت`); continue; }
    for (const match of matches) await prisma.$transaction(async (tx) => {
      const c = await tx.company.findUniqueOrThrow({ where: { id: match.id }, select: { id: true, isActive: true, type: true } });
      log(`\n## دمج "${m.companyName}"${matches.length > 1 ? ` (نسخة ${matches.findIndex((x) => x.id === c.id) + 1} من ${matches.length})` : ""} → فرع الوادي الفضي (ترخيص ${m.intoLicense})`);
      if (!c.isActive) log(`(الشركة متعطلة بالفعل — هنكمّل تنظيف التراخيص والموظفين)`);
      const target = await tx.license.findFirst({ where: { companyId: source.id, licenseNumber: m.intoLicense } });
      const branchId = branchByLicense.get(m.intoLicense) ?? target?.branchId ?? null;
      if (!target) { warn.push(`⚠️ ترخيص ${m.intoLicense} مش موجود في الوادي الفضي — "${m.companyName}" اتخطّت`); return; }

      // Safety: never merge a company that already has accounting or operations data.
      const [journals, sales, purchases, expensesRetail, expenses, salaryBatches, projects, portalUsers] = await Promise.all([
        tx.journalEntry.count({ where: { companyId: c.id, isDeleted: false } }),
        tx.grocerySaleInvoice.count({ where: { companyId: c.id } }),
        tx.groceryPurchaseInvoice.count({ where: { companyId: c.id } }),
        tx.groceryOperatingExpense.count({ where: { companyId: c.id } }),
        tx.expense.count({ where: { companyId: c.id, isDeleted: false } }),
        tx.salaryBatch.count({ where: { companyId: c.id } }),
        tx.constructionProject.count({ where: { companyId: c.id } }),
        tx.userRole.count({ where: { companyId: c.id } }),
      ]);
      const data = { journals, sales, purchases, expensesRetail, expenses, salaryBatches, projects, portalUsers };
      if (Object.values(data).some((n) => n > 0)) { warn.push(`⛔ "${m.companyName}" فيها بيانات ${JSON.stringify(data)} — مش هتتدمج، محتاجة قرار منك`); return; }

      const alWadiLicenses = await tx.license.findMany({ where: { companyId: source.id }, select: { id: true, licenseNumber: true } });
      const alWadiByNo = new Map(alWadiLicenses.map((l) => [l.licenseNumber, l.id]));
      const ownLicenses = await tx.license.findMany({ where: { companyId: c.id } });
      const licenseMap = new Map<string, string>(); // company license id -> Al Wadi license id
      for (const l of ownLicenses) {
        const same = alWadiByNo.get(l.licenseNumber);
        if (same) {
          licenseMap.set(l.id, same);
          // Employees anywhere (mostly Al Wadi's own) that point at the duplicate copy are
          // re-pointed to the original Al Wadi license, so nothing stays on a cancelled copy.
          const [onLic, onRes, onWp, assigns] = await Promise.all([
            tx.employee.count({ where: { licenseId: l.id } }), tx.employee.count({ where: { residencyLicenseId: l.id } }),
            tx.employee.count({ where: { workPermitLicenseId: l.id } }), tx.employeeLicenseAssignment.findMany({ where: { licenseId: l.id }, select: { id: true, employeeId: true } }),
          ]);
          const already = l.status === "CANCELLED" && (l.notes ?? "").includes(MERGED_NOTE);
          log(`- ترخيص ${l.licenseNumber}: مكرر من ترخيص الوادي الفضي → ${already ? "اتعلّم ملغي قبل كده" : "يتعلّم ملغي في الشركة القديمة"}؛ موظفين مربوطين بالنسخة يرجعوا للترخيص الأصلي: ترخيص ${onLic}، إقامة ${onRes}، إذن عمل ${onWp}، تعيين إضافي ${assigns.length}`);
          if (APPLY) {
            await tx.employee.updateMany({ where: { licenseId: l.id }, data: { licenseId: same } });
            await tx.employee.updateMany({ where: { residencyLicenseId: l.id }, data: { residencyLicenseId: same } });
            await tx.employee.updateMany({ where: { workPermitLicenseId: l.id }, data: { workPermitLicenseId: same } });
            for (const a of assigns) {
              const exists = await tx.employeeLicenseAssignment.findFirst({ where: { employeeId: a.employeeId, licenseId: same }, select: { id: true } });
              if (exists) warn.push(`⚠️ تعيين إضافي مكرر للموظف ${a.employeeId} على ${l.licenseNumber} — فضل على النسخة الملغية`);
              else await tx.employeeLicenseAssignment.update({ where: { id: a.id }, data: { licenseId: same } });
            }
            await tx.notification.updateMany({ where: { licenseId: l.id }, data: { licenseId: same, companyId: source.id } });
            if (branchId && !branchId.startsWith("(")) await tx.employee.updateMany({ where: { companyId: source.id, isDeleted: false, OR: [{ licenseId: same }, { residencyLicenseId: same }, { workPermitLicenseId: same }] }, data: { branchId } });
            if (!already) await tx.license.update({ where: { id: l.id }, data: { status: "CANCELLED", notes: [l.notes, MERGED_NOTE].filter(Boolean).join(" ") } });
          }
        } else {
          licenseMap.set(l.id, l.id);
          log(`- ترخيص ${l.licenseNumber} ${l.commercialNameAr}: مختلف → يتنقل للوادي الفضي كترخيص فرعي على نفس الفرع`);
          if (APPLY) {
            await tx.license.update({ where: { id: l.id }, data: { companyId: source.id, isMainLicense: false, mainLicenseId: target.mainLicenseId ?? target.id, branchId: branchId && !branchId.startsWith("(") ? branchId : null } });
            if (branchId && !branchId.startsWith("(")) await tx.employee.updateMany({ where: { companyId: source.id, isDeleted: false, OR: [{ licenseId: l.id }, { residencyLicenseId: l.id }, { workPermitLicenseId: l.id }] }, data: { branchId } });
          }
        }
      }

      const emps = await tx.employee.findMany({ where: { companyId: c.id, isDeleted: false }, select: { id: true, nameAr: true, civilId: true, clientGeneratedId: true, licenseId: true, residencyLicenseId: true, workPermitLicenseId: true, isActive: true, notes: true } });
      const civilIds = emps.map((e) => e.civilId).filter((x): x is string => !!x);
      const existing = civilIds.length ? await tx.employee.findMany({ where: { companyId: source.id, civilId: { in: civilIds } }, select: { civilId: true, isDeleted: true } }) : [];
      const inAlWadi = new Set(existing.map((e) => e.civilId));
      const mapLic = (id: string | null) => (id ? licenseMap.get(id) ?? id : null);
      let moved = 0, dup = 0;
      for (const e of emps) {
        if (e.civilId && inAlWadi.has(e.civilId)) {
          if (!e.isActive && (e.notes ?? "").includes(MERGED_NOTE)) continue;
          dup++;
          log(`- موظف مكرر (موجود في الوادي الفضي بنفس الرقم المدني): ${e.nameAr} → السجل المكرر يتوقف`);
          if (APPLY) await tx.employee.update({ where: { id: e.id }, data: { isActive: false, notes: [e.notes, MERGED_NOTE].filter(Boolean).join(" ") } });
          continue;
        }
        if (e.clientGeneratedId && await tx.employee.findFirst({ where: { companyId: source.id, clientGeneratedId: e.clientGeneratedId }, select: { id: true } })) {
          warn.push(`⚠️ ${e.nameAr}: clientGeneratedId متكرر في الوادي الفضي — اتخطّى`); continue;
        }
        moved++;
        log(`- موظف يتنقل للوادي الفضي على الفرع: ${e.nameAr}`);
        if (APPLY) await tx.employee.update({ where: { id: e.id }, data: { companyId: source.id, branchId: branchId?.startsWith("(") ? null : branchId, licenseId: mapLic(e.licenseId), residencyLicenseId: mapLic(e.residencyLicenseId), workPermitLicenseId: mapLic(e.workPermitLicenseId) } });
      }
      if (APPLY) {
        await moveNotifications(tx, source.id, emps.map((e) => e.id), []);
        if (c.isActive) await tx.company.update({ where: { id: c.id }, data: { isActive: false } });
      }
      log(`= ${moved} موظف اتنقل، ${dup} مكرر${c.isActive ? "، والشركة تتعطّل" : ""}`);
    }, { timeout: 120000, maxWait: 20000 });
  }
}



// ---------------------------------------------------------------- 3b) every retail company: active sub-licenses -> branches
/** Every company is a parent of its own branches: each active sub-license becomes a branch of
 * its company (same activity as the company), so retail sales can be recorded per branch and
 * employees can be placed on their branch. Al Wadi is handled above with per-branch activities. */
async function retailCompanyBranches(source: { id: string }) {
  const companies = await prisma.company.findMany({ where: { isActive: true, id: { not: source.id } }, select: { id: true, nameAr: true }, orderBy: { nameAr: "asc" } });
  log(`\n## فروع باقي الشركات (كل ترخيص فرعي ساري = فرع)`);
  for (const c of companies) {
    await prisma.$transaction(async (tx) => {
      const subs = await tx.license.findMany({ where: { companyId: c.id, isMainLicense: false, status: "ACTIVE" }, orderBy: { licenseNumber: "asc" } });
      if (!subs.length) return;
      const names = branchNames(subs);
      const lines: string[] = [];
      for (const sub of subs) {
        const bName = names.get(sub.id)!;
        const b = await ensureBranch(tx, c.id, sub, bName, null);
        const emps = await employeesOn(tx, c.id, [sub.id]);
        if (APPLY && emps.length && !b.id.startsWith("(")) await tx.employee.updateMany({ where: { id: { in: emps.map((e) => e.id) } }, data: { branchId: b.id } });
        lines.push(`  - ${b.created ? "فرع جديد" : "فرع موجود"}: ${bName} — ${emps.length} موظف`);
      }
      log(`- ${c.nameAr}:\n${lines.join("\n")}`);
    }, { timeout: 120000, maxWait: 20000 });
  }
}


// ---------------------------------------------------------------- 3c) legal sub-companies of Bergen International
/** Companies that run separately but are legally branches of Bergen International General
 * Trading: link them to it as their parent company. Their licenses, sections and books stay
 * exactly as they are (making the licenses "sub" would switch off main-license sections). */
const BERGEN_MAIN = "2004/4310";
const BERGEN_CHILDREN = ["نهر بيروت للسجائر والتبغ ومستلزماتها", "جوهرة بيرجن للهدايا والكماليات", "بيرجن العالميه لغسيل وتلميع السيارات في مواقف المجمعات التجارية"];
async function linkBergenChildren() {
  log(`\n## الشركات التابعة لبيرجن العالمية`);
  const parent = await prisma.company.findFirst({ where: { mainLicenseNumber: BERGEN_MAIN, isActive: true }, select: { id: true } });
  if (!parent && APPLY) { warn.push("⚠️ شركة بيرجن العالمية مش موجودة — الربط اتخطّى"); return; }
  for (const name of BERGEN_CHILDREN) {
    const c = await prisma.company.findFirst({ where: { nameAr: { startsWith: name.slice(0, 20) }, isActive: true }, select: { id: true, nameAr: true, parentCompanyId: true } });
    if (!c) { warn.push(`⚠️ "${name}" مش موجودة — اتخطّت`); continue; }
    const done = parent && c.parentCompanyId === parent.id;
    log(`- ${c.nameAr}: ${done ? "مربوطة قبل كده" : "تتربط بيرجن العالمية كشركة أم"}`);
    if (APPLY && parent && !done) await prisma.company.update({ where: { id: c.id }, data: { parentCompanyId: parent.id } });
  }
}

// ---------------------------------------------------------------- 4) attachments and linked records follow their owner
/**
 * Attachments are shown per company: an employee's files only when the attachment's company
 * equals the employee's company, license section files only under the license's company.
 * After licenses and employees move, their attachments must move with them. Idempotent: it
 * only touches rows whose company differs from their owner's current company.
 */
async function reconcileAttachments() {
  log(`\n## المرفقات`);
  const fixBranch = async (rows: { id: string; branchId: string | null }[], companyId: string) => {
    const branchIds = [...new Set(rows.map((r) => r.branchId).filter((x): x is string => !!x))];
    const valid = new Set((await prisma.branch.findMany({ where: { id: { in: branchIds }, companyId }, select: { id: true } })).map((b) => b.id));
    return (r: { branchId: string | null }) => (r.branchId && valid.has(r.branchId) ? r.branchId : null);
  };
  // License attachments (refModule LICENSE or entityType LICENSE)
  const licAtt = await prisma.attachment.findMany({ where: { OR: [{ refModule: "LICENSE" }, { entityType: "LICENSE" }] }, select: { id: true, companyId: true, branchId: true, refId: true, refModule: true, entityId: true, entityType: true } });
  const licIds = [...new Set(licAtt.map((a) => (a.entityType === "LICENSE" && a.entityId) || a.refId).filter(Boolean))] as string[];
  const licCompany = new Map((await prisma.license.findMany({ where: { id: { in: licIds } }, select: { id: true, companyId: true } })).map((l) => [l.id, l.companyId]));
  // Employee attachments: entityType EMPLOYEE, or any other attachment whose entity/ref id is an
  // employee (uploads from other screens), except payroll history files that stay with the books.
  const types = await prisma.attachment.groupBy({ by: ["refModule", "entityType"], where: { deletedAt: null }, _count: { _all: true } });
  log(`- كل المرفقات حسب النوع: ${types.map((t) => `${t.refModule}/${t.entityType ?? "-"}: ${t._count._all}`).join("، ")}`);
  const candidates = await prisma.attachment.findMany({ where: { refModule: { notIn: ["LICENSE", "END_OF_SERVICE", "LEAVE_PAY", "CONTRACTING", "VEHICLE"] }, OR: [{ entityType: "EMPLOYEE" }, { entityType: null }] }, select: { id: true, companyId: true, branchId: true, entityId: true, refId: true, entityType: true } });
  const candidateIds = [...new Set(candidates.flatMap((a) => [a.entityId, a.refId]).filter(Boolean))] as string[];
  const knownEmployees = new Set((await prisma.employee.findMany({ where: { id: { in: candidateIds } }, select: { id: true } })).map((e) => e.id));
  const empAtt = candidates.map((a) => ({ ...a, entityId: a.entityType === "EMPLOYEE" ? a.entityId : (a.entityId && knownEmployees.has(a.entityId) ? a.entityId : a.refId) })).filter((a) => a.entityId && knownEmployees.has(a.entityId));
  const empIds = [...new Set(empAtt.map((a) => a.entityId).filter(Boolean))] as string[];
  const emp = new Map((await prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, companyId: true, branchId: true } })).map((e) => [e.id, e]));

  const moves: { id: string; to: string; branchId: string | null; what: string }[] = [];
  for (const a of licAtt) {
    const owner = licCompany.get(((a.entityType === "LICENSE" && a.entityId) || a.refId) as string);
    if (owner && a.companyId !== owner) moves.push({ id: a.id, to: owner, branchId: a.branchId, what: "ترخيص" });
  }
  for (const a of empAtt) {
    const e = a.entityId ? emp.get(a.entityId) : undefined;
    if (e && a.companyId !== e.companyId) moves.push({ id: a.id, to: e.companyId, branchId: e.branchId ?? null, what: "موظف" });
  }
  // Proof line: how many employee files belong to employees now in the companies built from licenses.
  const newCompanyIds = (await prisma.company.findMany({ where: { mainLicenseNumber: { in: MAINS.map((m) => m.no) } }, select: { id: true } })).map((c) => c.id);
  const filesOfMoved = empAtt.filter((a) => newCompanyIds.includes(emp.get(a.entityId as string)?.companyId ?? ""));
  log(`- مرفقات موظفين الشركات الجديدة: ${filesOfMoved.length} (منها ${filesOfMoved.filter((a) => newCompanyIds.includes(a.companyId ?? "")).length} في مكانها الصح بالفعل)`);
  const byWhat = moves.reduce<Record<string, number>>((m, x) => ({ ...m, [x.what]: (m[x.what] ?? 0) + 1 }), {});
  log(`- مرفقات هتتنقل مع صاحبها: ترخيص ${byWhat["ترخيص"] ?? 0}، موظف ${byWhat["موظف"] ?? 0}`);
  if (APPLY) {
    for (const to of [...new Set(moves.map((m) => m.to))]) {
      const group = moves.filter((m) => m.to === to);
      const branchFor = await fixBranch(group, to);
      for (const m of group) await prisma.attachment.update({ where: { id: m.id }, data: { companyId: to, branchId: branchFor(m) } });
    }
  }

  // Vehicles registered on a license that moved: report only (they may carry expense history).
  const vehicles = await prisma.vehicle.findMany({ where: { licenseId: { not: null } }, select: { id: true, companyId: true, licenseId: true, plateNumber: true } }).catch(() => [] as { id: string; companyId: string; licenseId: string | null; plateNumber?: string | null }[]);
  const vLic = new Map((await prisma.license.findMany({ where: { id: { in: vehicles.map((v) => v.licenseId!).filter(Boolean) } }, select: { id: true, companyId: true, licenseNumber: true } })).map((l) => [l.id, l]));
  const strayVehicles = vehicles.filter((v) => v.licenseId && vLic.get(v.licenseId) && vLic.get(v.licenseId)!.companyId !== v.companyId);
  for (const v of strayVehicles) warn.push(`🚗 سيارة ${v.plateNumber ?? v.id} مسجلة على ترخيص ${vLic.get(v.licenseId!)!.licenseNumber} اللي اتنقل، والسيارة لسه في شركتها القديمة — محتاجة قرار`);
  const agr = await prisma.investorAccountAgreement.findMany({ where: { licenseId: { not: null } }, select: { companyId: true, licenseId: true } });
  const agrLic = new Map((await prisma.license.findMany({ where: { id: { in: agr.map((a) => a.licenseId!) } }, select: { id: true, companyId: true } })).map((l) => [l.id, l.companyId]));
  const strayAgreements = agr.filter((a) => agrLic.get(a.licenseId!) && agrLic.get(a.licenseId!) !== a.companyId).length;
  log(`- اتفاقيات مستثمرين على تراخيص اتنقلت: ${strayAgreements}${strayAgreements ? " (بتفضل في دفاتر الشركة القديمة — للعلم)" : ""}`);
  log(`- سيارات على تراخيص اتنقلت: ${strayVehicles.length}`);
}

async function main() {
  const dbName = (process.env.DATABASE_URL ?? "").split("/").pop()?.split("?")[0] ?? "?";
  log(`# تقرير إعادة تنظيم الشركات — ${APPLY ? "تنفيذ" : "تجربة (من غير أي تعديل)"}`);
  log(`قاعدة البيانات: ${dbName} — ${new Date().toISOString()}`);
  if (APPLY && process.env.RESTRUCTURE_CONFIRM !== dbName) throw new Error(`Safety stop: set RESTRUCTURE_CONFIRM=${dbName} to apply on this database`);
  const source = await prisma.company.findUnique({ where: { id: SOURCE_ID }, select: { id: true, groupId: true, nameAr: true } });
  if (!source) throw new Error("Al Wadi company not found");

  for (const spec of MAINS) await extractMain(source, spec);
  const branches = await alWadiBranches(source);
  await mergeBack(source, branches);
  await retailCompanyBranches(source);
  await linkBergenChildren();
  await reconcileAttachments();

  log(`\n## تنبيهات`);
  if (!warn.length) log("مفيش");
  for (const w of warn) log(w);
  const out = path.join("scripts", "out");
  fs.mkdirSync(out, { recursive: true });
  const file = path.join(out, `restructure-${APPLY ? "applied" : "dry-run"}.md`);
  fs.writeFileSync(file, report.join("\n"));
  console.log(`\nREPORT: ${file}`);
}

main().catch((e) => { console.error("FAILED:", e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
