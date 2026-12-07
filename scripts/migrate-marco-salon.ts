/**
 * Moves the owner-managed "صالون ماركو سيزر" into the new barber-salon company
 * "صالون ماركو سيزر لحلاقة الرجال" (a company under Al Wadi Al Fiddi):
 *   - KNET statement revenues with status MATCHED or REVIEW  -> KNET sales (with journal entries)
 *     (UNMATCHED rows are other merchants on the same bank statement: not moved)
 *   - the partner's uploaded expense invoices (not deleted)   -> cash expenses, with their image
 *   - Marco's partner login becomes an operations account of the new salon (same email/password)
 *   - employee NAMES only (no civil id / residency) for the salon's staff
 *   - the new company gets Al Wadi Al Fiddi as its parent company
 * Licenses are not touched. The old records stay in the old company untouched.
 *
 *   npx tsx scripts/migrate-marco-salon.ts            -> dry run
 *   RESTRUCTURE_CONFIRM=<db> npx tsx scripts/migrate-marco-salon.ts --apply
 * Idempotent: anything already moved (same reference) is skipped.
 */
import { PrismaClient } from "@prisma/client";
import { postRetailEntry } from "../lib/retail/posting";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const AL_WADI = "co-silver-valley";
const STAFF_NAMES = ["احمد علي احمد فرحات", "ماركو الشهيد عاطف سلوانس", "مينا العجايبي عاطف مرقص"];
const NOTE = "منقول من صالون ماركو سيزر (شركات المالك)";

async function main() {
  const db = (process.env.DATABASE_URL ?? "").split("/").pop()?.split("?")[0] ?? "";
  console.log(`# نقل صالون ماركو سيزر — ${APPLY ? "تنفيذ" : "تجربة (من غير أي تعديل)"} — قاعدة ${db}`);
  if (APPLY && process.env.RESTRUCTURE_CONFIRM !== db) throw new Error(`Safety stop: set RESTRUCTURE_CONFIRM=${db} to apply on this database`);

  const old = await prisma.company.findFirstOrThrow({ where: { nameAr: "صالون ماركو سيزر", type: "OWNER_MANAGED" }, select: { id: true } });
  const target = await prisma.company.findFirstOrThrow({ where: { type: "BARBER_SALON", nameAr: { startsWith: "صالون ماركو سيزر" } }, select: { id: true, nameAr: true, parentCompanyId: true } });
  const admin = await prisma.user.findFirstOrThrow({ where: { isSuperAdmin: true }, select: { id: true } });

  // 1) parent company
  console.log(`\n## الشركة الأم: ${target.parentCompanyId === AL_WADI ? "مربوطة بالوادي الفضي قبل كده" : "تتربط بالوادي الفضي"}`);
  if (APPLY && target.parentCompanyId !== AL_WADI) await prisma.company.update({ where: { id: target.id }, data: { parentCompanyId: AL_WADI } });

  // 2) sales from KNET revenues
  const revenues = await prisma.ownerManagedRevenue.findMany({ where: { companyId: old.id, status: { in: ["MATCHED", "REVIEW"] }, voidedAt: null, import: { cancelledAt: null } }, orderBy: { transactionDate: "asc" } });
  let salesNew = 0, salesSkip = 0, salesSum = 0, salesFail = 0;
  for (const r of revenues) {
    const ref = `MARCO-${r.transactionReference || r.id}`.slice(0, 191);
    const exists = await prisma.grocerySaleInvoice.findUnique({ where: { companyId_invoiceNumber: { companyId: target.id, invoiceNumber: ref } }, select: { id: true } });
    if (exists) { salesSkip++; continue; }
    const date = r.transactionDate ?? r.postingDate ?? r.createdAt;
    salesNew++; salesSum += Number(r.amount);
    if (!APPLY) continue;
    const sale = await prisma.grocerySaleInvoice.create({ data: { companyId: target.id, invoiceNumber: ref, date, amount: r.amount, paymentMethod: "KNET", inventoryCost: 0, notes: `${NOTE} — ${r.status === "REVIEW" ? "كانت تحت المراجعة" : "مؤكدة"}`.slice(0, 1000), createdById: admin.id } });
    try { await postRetailEntry({ companyId: target.id, userId: admin.id, date, kind: "SALE", amount: Number(r.amount), paymentMethod: "KNET", refId: sale.id }); }
    catch (e) { salesFail++; await prisma.grocerySaleInvoice.delete({ where: { id: sale.id } }); console.log(`  ⚠️ ${ref}: ${e instanceof Error ? e.message : e}`); }
  }
  console.log(`\n## المبيعات (كي نت): ${salesNew} جديدة بمجموع ${salesSum.toFixed(3)} د.ك، ${salesSkip} اتنقلت قبل كده${salesFail ? `، ${salesFail} فشلت` : ""}`);

  // 3) expenses
  const expenses = await prisma.ownerManagedExpense.findMany({ where: { companyId: old.id, deletedAt: null }, orderBy: { invoiceDate: "asc" } });
  let expNew = 0, expSkip = 0, expSum = 0;
  for (const e of expenses) {
    const ref = `MARCO-EXP-${e.id}`;
    const exists = await prisma.groceryOperatingExpense.findUnique({ where: { companyId_reference: { companyId: target.id, reference: ref } }, select: { id: true } });
    if (exists) { expSkip++; continue; }
    expNew++; expSum += Number(e.amount);
    if (!APPLY) continue;
    const row = await prisma.groceryOperatingExpense.create({ data: { companyId: target.id, reference: ref, date: e.invoiceDate, amount: e.amount, paymentMethod: "CASH", fileUrl: e.imageUrl, notes: [NOTE, e.notes].filter(Boolean).join(" — ").slice(0, 1000), createdById: admin.id } });
    try { await postRetailEntry({ companyId: target.id, userId: admin.id, date: e.invoiceDate, kind: "EXPENSE", amount: Number(e.amount), paymentMethod: "CASH", refId: row.id }); }
    catch (err) { await prisma.groceryOperatingExpense.delete({ where: { id: row.id } }); console.log(`  ⚠️ ${ref}: ${err instanceof Error ? err.message : err}`); }
  }
  console.log(`## المصروفات (نقدي): ${expNew} جديدة بمجموع ${expSum.toFixed(3)} د.ك، ${expSkip} اتنقلت قبل كده`);

  // 4) Marco's login -> operations account of the new salon
  const partners = await prisma.ownerManagedPartner.findMany({ where: { companyId: old.id }, select: { name: true, userId: true, user: { select: { email: true, accountType: true } } } });
  const role = APPLY ? await prisma.role.upsert({ where: { name: "GROCERY_EMPLOYEE" }, update: {}, create: { name: "GROCERY_EMPLOYEE", nameAr: "موظف عمليات - تسجيل المبيعات والمشتريات والمصروفات" } }) : null;
  for (const p of partners) {
    const hasRole = await prisma.userRole.findFirst({ where: { userId: p.userId, companyId: target.id, role: { name: "GROCERY_EMPLOYEE" } }, select: { id: true } });
    const done = p.user.accountType === "GROCERY_EMPLOYEE" && !!hasRole;
    console.log(`\n## حساب ${p.name}: ${done ? "اتحوّل قبل كده" : "يتحوّل لموظف عمليات في الصالون الجديد (نفس الإيميل والباسوورد)"}`);
    if (!APPLY || done) continue;
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: p.userId }, data: { accountType: "GROCERY_EMPLOYEE" } });
      if (!hasRole) await tx.userRole.create({ data: { userId: p.userId, roleId: role!.id, companyId: target.id } });
      const access = await tx.userCompanyAccess.findFirst({ where: { userId: p.userId, companyId: target.id }, select: { id: true } });
      if (!access) await tx.userCompanyAccess.create({ data: { userId: p.userId, companyId: target.id, roleId: role!.id, canView: true, canCreate: true } });
      await tx.auditLog.create({ data: { userId: admin.id, companyId: target.id, action: "CONVERT_OWNER_PARTNER_TO_OPERATIONS_ACCOUNT", module: "grocery", resourceId: p.userId, resourceType: "User", newValues: { from: old.id } } });
    });
  }

  // 5) staff names only
  console.log(`\n## الموظفين (الأسماء بس)`);
  for (const name of STAFF_NAMES) {
    const exists = await prisma.employee.findFirst({ where: { companyId: target.id, nameAr: name, isDeleted: false }, select: { id: true } });
    console.log(`- ${name}: ${exists ? "موجود قبل كده" : "يتضاف (من غير رقم مدني أو إقامة)"}`);
    if (APPLY && !exists) await prisma.employee.create({ data: { companyId: target.id, nameAr: name, type: "OFFICE_EMPLOYEE", notes: "اتنقل الاسم بس — تُستكمل الإقامة على الترخيص الجديد" } });
  }
  console.log("\nDONE");
}
main().catch((e) => { console.error("FAILED:", e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
