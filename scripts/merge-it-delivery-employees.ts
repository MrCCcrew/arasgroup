/**
 * Merges the employees of "اي تي ديليفري" that are recorded twice: once in IT Delivery
 * itself (the full, current record) and once still on Al Wadi Al Fiddi (the old system
 * that held every license). Matched by civil id.
 *
 *   - IT Delivery's record is the base and keeps all of its data.
 *   - From the Al Wadi copy it takes, only where IT Delivery's is empty:
 *       employee number. Residency expiry: the later of the two dates.
 *   - The Al Wadi copy's attachments move to the IT Delivery record.
 *   - The Al Wadi copy is then archived (isDeleted, inactive, with a note). It is not erased,
 *     so any salary/advance history it carries stays intact in Al Wadi's books.
 *
 * Al Wadi employees shown in IT Delivery (through an IT Delivery license) that have no IT
 * Delivery copy are moved to IT Delivery with their attachments.
 *
 *   npx tsx scripts/merge-it-delivery-employees.ts            -> dry run (changes nothing)
 *   RESTRUCTURE_CONFIRM=<db> npx tsx scripts/merge-it-delivery-employees.ts --apply
 * Idempotent: archived copies and moved employees are not picked up again.
 */
import { PrismaClient, type Prisma } from "@prisma/client";
import { employeeCompanyScope } from "../lib/hr/employee-list";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const TARGET = "co-it-delivery";
const SOURCE = "co-silver-valley";
const MERGED_NOTE = "مدموج في موظف اي تي ديليفري";
// Payroll history files belong to the financial records, which stay with the archived copy.
const PAYROLL_MODULES = ["END_OF_SERVICE", "LEAVE_PAY"];

const norm = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : "—");
const tail = (s: string | null | undefined) => (s ? `…${norm(s).slice(-4)}` : "—");

async function attachmentsOf(employeeId: string) {
  return prisma.attachment.findMany({
    where: { deletedAt: null, OR: [{ entityType: "EMPLOYEE", entityId: employeeId }, { entityType: null, refId: employeeId }, { entityId: employeeId }] },
    select: { id: true, refModule: true, refId: true, companyId: true },
  });
}

const COUNTS = {
  salaryPayments: true, salaryItems: true, employeeAdvances: true, expenses: true, endOfServiceCalcs: true,
  leavePayCalcs: true, managerSalaryLines: true, deliveryInvoices: true, violations: true, assetCustodies: true,
  tickets: true, licenseAssignments: true, investorAccountAgreements: true, claimBeneficiaries: true, assignedVehicles: true,
} as const;
const COUNT_LABELS: Record<keyof typeof COUNTS, string> = {
  salaryPayments: "دفعات رواتب", salaryItems: "بنود رواتب", employeeAdvances: "سلف", expenses: "مصروفات",
  endOfServiceCalcs: "نهاية خدمة", leavePayCalcs: "بدل إجازة", managerSalaryLines: "رواتب مدير", deliveryInvoices: "فواتير توصيل",
  violations: "مخالفات", assetCustodies: "عهد", tickets: "تذاكر", licenseAssignments: "تعيين على تراخيص",
  investorAccountAgreements: "اتفاقيات مستثمر", claimBeneficiaries: "مطالبات مستثمر", assignedVehicles: "سيارات",
};
const history = (c: Record<string, number>) =>
  (Object.keys(COUNTS) as (keyof typeof COUNTS)[]).filter((k) => c[k] > 0).map((k) => `${COUNT_LABELS[k]} ${c[k]}`).join("، ");

async function main() {
  const db = (process.env.DATABASE_URL ?? "").split("/").pop()?.split("?")[0] ?? "";
  console.log(`# دمج موظفين اي تي ديليفري المكررين — ${APPLY ? "تنفيذ" : "تجربة (من غير أي تعديل)"} — قاعدة ${db}`);
  if (APPLY && process.env.RESTRUCTURE_CONFIRM !== db) throw new Error(`Safety stop: set RESTRUCTURE_CONFIRM=${db} to apply on this database`);

  const target = await prisma.company.findUniqueOrThrow({ where: { id: TARGET }, select: { id: true, nameAr: true } });
  const inScope = await prisma.employee.findMany({
    where: { isDeleted: false, AND: [employeeCompanyScope(TARGET)] },
    include: {
      license: { select: { licenseNumber: true, companyId: true } },
      residencyLicense: { select: { licenseNumber: true, companyId: true } },
      workPermitLicense: { select: { licenseNumber: true, companyId: true } },
      licenseAssignments: { select: { license: { select: { licenseNumber: true, companyId: true } } } },
      _count: { select: COUNTS },
    },
  });
  const own = inScope.filter((e) => e.companyId === TARGET);
  const fromWadi = inScope.filter((e) => e.companyId === SOURCE);
  const others = inScope.filter((e) => e.companyId !== TARGET && e.companyId !== SOURCE);
  const byCivil = new Map(own.filter((e) => norm(e.civilId)).map((e) => [norm(e.civilId), e]));
  console.log(`${target.nameAr}: ${own.length} موظف في الشركة، و${fromWadi.length} ظاهرين من الوادي الفضي${others.length ? `، و${others.length} من شركات تانية (مش هنلمسهم)` : ""}`);

  // ---- 1) duplicates ------------------------------------------------------------
  const pairs = fromWadi.filter((w) => byCivil.has(norm(w.civilId))).map((w) => ({ w, it: byCivil.get(norm(w.civilId))! }));
  console.log(`\n## الموظفين المكررين: ${pairs.length}`);
  let nums = 0, res = 0, files = 0, kept = 0;
  const mergePair = async (it: { id: string; nameAr: string; civilId: string | null; employeeNumber: string | null; residencyExpiry: Date | null; branchId: string | null; licenseId: string | null }, w: { id: string; civilId: string | null; employeeNumber: string | null; residencyExpiry: Date | null; notes: string | null; _count: unknown }, extra = "") => {
    const data: Prisma.EmployeeUpdateInput = {};
    const notes: string[] = [];
    if (!it.employeeNumber && w.employeeNumber) { data.employeeNumber = w.employeeNumber; notes.push(`رقم الموظف ← ${w.employeeNumber}`); nums++; }
    else if (it.employeeNumber && w.employeeNumber && it.employeeNumber !== w.employeeNumber) notes.push(`رقم الموظف يفضل ${it.employeeNumber} (الوادي: ${w.employeeNumber})`);
    // Same year with day and month swapped (e.g. 2027-03-05 / 2027-05-03) is a data-entry slip
    // in one of the two copies, not a renewal: never pick "the later" one automatically.
    const swapped = (a: Date, b: Date) => a.getUTCFullYear() === b.getUTCFullYear() && a.getUTCMonth() + 1 === b.getUTCDate() && a.getUTCDate() === b.getUTCMonth() + 1 && +a !== +b;
    if (w.residencyExpiry && it.residencyExpiry && swapped(w.residencyExpiry, it.residencyExpiry)) {
      notes.push(`⚠ انتهاء الإقامة يفضل ${day(it.residencyExpiry)} — الوادي ${day(w.residencyExpiry)}: اليوم والشهر مقلوبين في واحدة منهم، راجعه من صورة الإقامة`);
    } else if (w.residencyExpiry && (!it.residencyExpiry || w.residencyExpiry > it.residencyExpiry)) {
      data.residencyExpiry = w.residencyExpiry; notes.push(`انتهاء الإقامة ${day(it.residencyExpiry)} ← ${day(w.residencyExpiry)}`); res++;
    } else if (w.residencyExpiry && it.residencyExpiry && +w.residencyExpiry !== +it.residencyExpiry) {
      notes.push(`انتهاء الإقامة يفضل ${day(it.residencyExpiry)} (الوادي أقدم: ${day(w.residencyExpiry)})`);
    }
    const att = await attachmentsOf(w.id);
    const movable = att.filter((a) => !PAYROLL_MODULES.includes(a.refModule));
    const stay = att.length - movable.length;
    if (movable.length) { notes.push(`${movable.length} مرفق يتنقل`); files += movable.length; }
    if (stay) notes.push(`${stay} مرفق رواتب يفضل مع النسخة القديمة`);
    // Extra license assignments follow the employee (they are not financial records).
    const itLicenses = new Set((await prisma.employeeLicenseAssignment.findMany({ where: { employeeId: it.id }, select: { licenseId: true } })).map((x) => x.licenseId));
    const wAssign = await prisma.employeeLicenseAssignment.findMany({ where: { employeeId: w.id }, select: { id: true, licenseId: true, license: { select: { licenseNumber: true } } } });
    const moveAssign = wAssign.filter((x) => !itLicenses.has(x.licenseId) && x.licenseId !== it.licenseId);
    if (moveAssign.length) notes.push(`تعيين إضافي يتنقل: ${moveAssign.map((x) => x.license.licenseNumber).join("، ")}`);
    const counts = { ...(w._count as unknown as Record<string, number>), licenseAssignments: 0 };
    const h = history(counts);
    if (h) { notes.push(`سجلات على نسخة الوادي تفضل في دفاتره: ${h}`); kept++; }
    console.log(`- ${it.nameAr} (مدني ${tail(it.civilId)}${extra}): ${notes.length ? notes.join("؛ ") : "مفيش بيانات تتنقل"} → نسخة الوادي تتأرشف`);

    if (APPLY) {
      await prisma.$transaction(async (tx) => {
        if (Object.keys(data).length) await tx.employee.update({ where: { id: it.id }, data });
        if (moveAssign.length) await tx.employeeLicenseAssignment.updateMany({ where: { id: { in: moveAssign.map((x) => x.id) } }, data: { employeeId: it.id } });
        for (const a of movable) {
          await tx.attachment.update({ where: { id: a.id }, data: { companyId: TARGET, branchId: it.branchId ?? null, entityType: "EMPLOYEE", entityId: it.id, ...(a.refId === w.id ? { refId: it.id } : {}) } });
        }
        await tx.employee.update({
          where: { id: w.id },
          data: { isDeleted: true, deletedAt: new Date(), isActive: false, notes: [w.notes, `${MERGED_NOTE} (${it.id})`].filter(Boolean).join(" — ").slice(0, 2000) },
        });
      });
    }
  };
  for (const { w, it } of pairs) await mergePair(it, w);
  console.log(`= ${pairs.length} موظف: رقم موظف ${nums}، تاريخ إقامة ${res}، مرفقات ${files}${kept ? `، و${kept} نسخة عليها سجلات مالية بتفضل في دفاتر الوادي` : ""}`);

  // ---- 2) Al Wadi employees with no IT Delivery copy -----------------------------
  const singles = fromWadi.filter((w) => !byCivil.has(norm(w.civilId)));
  console.log(`\n## موظفين الوادي اللي ملهمش نسخة في اي تي ديليفري: ${singles.length} → يتنقلوا`);
  for (const w of singles) {
    const how = [
      w.license?.companyId === TARGET ? `ترخيص ${w.license.licenseNumber}` : null,
      w.residencyLicense?.companyId === TARGET ? `إقامة على ${w.residencyLicense.licenseNumber}` : null,
      w.workPermitLicense?.companyId === TARGET ? `إذن عمل على ${w.workPermitLicense.licenseNumber}` : null,
      ...w.licenseAssignments.filter((a) => a.license.companyId === TARGET).map((a) => `تعيين إضافي على ${a.license.licenseNumber}`),
    ].filter(Boolean).join("، ");
    const elsewhere = [w.license, w.residencyLicense, w.workPermitLicense, ...w.licenseAssignments.map((a) => a.license)]
      .filter((l): l is { licenseNumber: string; companyId: string } => !!l && l.companyId !== TARGET).map((l) => l.licenseNumber);
    if (norm(w.civilId) && (await prisma.employee.findFirst({ where: { companyId: TARGET, civilId: w.civilId }, select: { id: true } }))) {
      console.log(`- ${w.nameAr}: ⚠ رقمه المدني موجود في اي تي ديليفري بصيغة مختلفة — اتخطّى`);
      continue;
    }
    const att = await attachmentsOf(w.id);
    const h = history(w._count as unknown as Record<string, number>);
    console.log(`- ${w.nameAr} (مدني ${tail(w.civilId)}، رقم ${w.employeeNumber ?? "—"}): مربوط بـ ${how || "—"}${elsewhere.length ? `؛ ⚠ وكمان على تراخيص بره اي تي: ${[...new Set(elsewhere)].join("، ")}` : ""}؛ ${att.length} مرفق${h ? `؛ سجلات: ${h}` : ""}`);
    if (APPLY) {
      const position = w.positionId ? await prisma.employeePosition.findUnique({ where: { id: w.positionId }, select: { companyId: true } }) : null;
      await prisma.$transaction(async (tx) => {
        await tx.employee.update({
          where: { id: w.id },
          data: { companyId: TARGET, branchId: null, ...(position && position.companyId !== TARGET ? { positionId: null } : {}) },
        });
        if (att.length) await tx.attachment.updateMany({ where: { id: { in: att.map((a) => a.id) } }, data: { companyId: TARGET, branchId: null } });
      });
    }
  }

  // ---- 3) same person twice inside IT Delivery under a mistyped civil id -----------
  // (e.g. the Al Wadi copy had an extra digit, so it was moved instead of merged).
  // Same Arabic name AND same main license AND same residency expiry. The driver record /
  // the fuller record is the base.
  const nm = (x: string) => x.replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/\s+/g, " ").trim();
  const current = await prisma.employee.findMany({
    where: { companyId: TARGET, isDeleted: false },
    include: { driver: { select: { id: true } }, _count: { select: COUNTS } },
    orderBy: { createdAt: "asc" },
  });
  const groups = new Map<string, typeof current>();
  // Same name inside IT Delivery. (First run also required the same license and residency
  // date; two inactive pairs differ there, so the name alone decides — review the dry run.)
  for (const e of current) { const k = nm(e.nameAr); groups.set(k, [...(groups.get(k) ?? []), e]); }
  const twins = [...groups.values()].filter((g) => g.length === 2);
  console.log(`\n## نفس الاسم مرتين في اي تي ديليفري: ${twins.length}`);
  const filled = (e: (typeof current)[number]) => Object.values(e).filter((v) => v !== null && v !== "").length;
  for (const g of twins) {
    const [it, w] = [...g].sort((a, b) => Number(!!b.driver) - Number(!!a.driver) || filled(b) - filled(a) || +a.createdAt - +b.createdAt);
    if (w.driver) { console.log(`- ${it.nameAr}: ⚠ النسختين عليهم بيانات سائق — اتخطّى، محتاج مراجعة يدوية`); continue; }
    await mergePair(it, w, ` — ${it.isActive ? "نشط" : "معطّل"}، النسخة التانية ${w.isActive ? "نشطة" : "معطّلة"}، مدني ${tail(w.civilId)} (${norm(w.civilId).length} رقم)`);
  }
  const triples = [...groups.values()].filter((g) => g.length > 2);
  if (triples.length) console.log(`⚠ ${triples.length} اسم متكرر أكتر من مرتين — اتخطّى: ${triples.map((g) => g[0].nameAr).join("، ")}`);

  // ---- 4) Al Wadi copies of IT Delivery employees that are NOT on an IT license ------
  // (they never showed in IT Delivery's list, so step 1 did not see them).
  const itNow = await prisma.employee.findMany({ where: { companyId: TARGET, isDeleted: false }, select: { id: true, nameAr: true, civilId: true, employeeNumber: true, residencyExpiry: true, branchId: true, licenseId: true } });
  const itByCivil = new Map(itNow.filter((e) => norm(e.civilId)).map((e) => [norm(e.civilId), e]));
  const wadiCopies = (await prisma.employee.findMany({
    where: { companyId: SOURCE, isDeleted: false, civilId: { not: null } },
    include: { _count: { select: COUNTS } },
  })).filter((w) => itByCivil.has(norm(w.civilId)));
  console.log(`\n## نسخ في الوادي الفضي لموظفين اي تي ديليفري (مش على ترخيص اي تي): ${wadiCopies.length}`);
  for (const w of wadiCopies) {
    const last = await prisma.salaryPayment.findFirst({ where: { employeeId: w.id }, orderBy: [{ batch: { year: "desc" } }, { batch: { month: "desc" } }], select: { batch: { select: { year: true, month: true } } } });
    await mergePair(itByCivil.get(norm(w.civilId))!, w, `${w.isActive ? "" : " — نسخة الوادي معطّلة"}${last ? ` — ⚠ آخر راتب من الوادي ${last.batch.year}-${last.batch.month}` : ""}`);
  }

  console.log(`\nDONE${APPLY ? "" : " — تجربة بس، مفيش أي تعديل"}`);
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
