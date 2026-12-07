import { createHash } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireRequestSession, assertCompanyAccess, assertPermission } from "@/lib/auth/access";
import { prisma } from "@/lib/db";
import { retailEnabledCompany } from "@/lib/retail/activity";
import { takePreview } from "@/lib/owner-management/preview-store";
import { uploadToR2 } from "@/lib/storage/r2";
import { createJournalEntry, getCurrentFiscalYear, postJournalEntry } from "@/lib/accounting/journal-engine";
import { classifyStatementRows, KNET_STATEMENT_DESCRIPTION } from "@/lib/grocery/statement-history";

export const runtime = "nodejs";
async function postKnetRevenue(companyId: string, userId: string, refId: string, date: Date, amount: number) {
  const company = await prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { type: true } });
  const revenue = company.type === "CLOTHING_RETAIL" ? "4053" : ["FABRIC_RETAIL", "TAILORING_FABRIC_RETAIL"].includes(company.type) ? "4054" : company.type === "TAILORING" ? "4055" : company.type === "TOBACCO_SHISHA" ? "4056" : company.type === "MOBILE_REPAIR_ACCESSORIES" ? "4057" : company.type === "BARBER_SALON" ? "4058" : company.type === "GIFTS_RETAIL" ? "4059" : "4050";
  const accounts = await prisma.chartOfAccount.findMany({ where: { companyId, code: { in: ["1020", revenue] } }, select: { id: true, code: true } });
  const ids = new Map(accounts.map((a) => [a.code, a.id]));
  if (!ids.get("1020") || !ids.get(revenue)) throw new Error("Required KNET or revenue account is missing");
  const entry = await createJournalEntry({ companyId, fiscalYearId: await getCurrentFiscalYear(companyId), date, descriptionAr: KNET_STATEMENT_DESCRIPTION, type: "GENERAL", refModule: "grocery", refId, isAutomatic: true, createdById: userId, lines: [{ accountId: ids.get("1020")!, debit: amount, credit: 0 }, { accountId: ids.get(revenue)!, debit: 0, credit: amount }] });
  await postJournalEntry(entry.id, userId);
}
export async function POST(request: NextRequest, { params }: { params: Promise<{ companyId: string }> }) {
  const session = await requireRequestSession(request); if (session instanceof NextResponse) return session;
  const { companyId } = await params;
  const companyError = assertCompanyAccess(session, companyId); if (companyError) return companyError;
  const permissionError = assertPermission(session, "GROCERY", "UPDATE", { companyId }); if (permissionError) return permissionError;
  const company = await retailEnabledCompany(companyId);
  if (!company) return NextResponse.json({ success: false, error: "Retail operations are not enabled" }, { status: 404 });
  const body = await request.json().catch(() => ({}));
  const token = String(body.token || ""); const preview = takePreview(token, companyId, session.id);
  // العمليات اللي اتستوردت قبل كده واتحذفت: ترجع إلا لو المستخدم اختار يسيبها محذوفة
  const restoreDeleted = body.restoreDeleted !== false;
  if (!preview) return NextResponse.json({ success: false, error: "Preview expired. Upload the statement again." }, { status: 410 });
  const fileHash = createHash("sha256").update(preview.bytes).digest("hex");
  // نفس الكشف ممكن يترفع تاني: العمليات الموجودة بتتخطى، والمحذوفة قبل كده بترجع ومتعلّم عليها
  const previous = await prisma.groceryBankStatement.findFirst({ where: { companyId, fileHash }, select: { id: true, importedCount: true } });
  const ready = preview.rows.filter((row) => row.status === "MATCHED" && row.transactionDate && Number(row.amount) > 0 && row.transactionReference);
  const states = await classifyStatementRows(companyId, ready);
  const url = await uploadToR2(`grocery/${companyId}/statements/${fileHash}.pdf`, preview.bytes, "application/pdf");
  const result = await prisma.$transaction(async (tx) => {
    const statement = previous
      ? await tx.groceryBankStatement.update({ where: { id: previous.id }, data: { confirmedAt: new Date() } })
      : await tx.groceryBankStatement.create({ data: { companyId, fileUrl: url, fileHash, importedCount: 0, confirmedAt: new Date(), createdById: session.id } });
    let imported = 0; let duplicates = 0; let restored = 0; let skippedDeleted = 0; const sales: Array<{ id: string; date: Date; amount: number }> = [];
    for (const row of ready) {
      const reference = row.transactionReference || "KNET-" + createHash("sha256").update(row.rawRowText).digest("hex").slice(0, 20);
      if (await tx.grocerySaleInvoice.findFirst({ where: { companyId, invoiceNumber: reference }, select: { id: true } })) { duplicates++; continue; }
      const wasDeleted = states.get(row) === "DELETED_BEFORE";
      if (wasDeleted && !restoreDeleted) { skippedDeleted++; continue; }
      const note = (wasDeleted ? "⚠ أُعيد استيرادها بعد حذف سابق — " : "") + "KNET statement import: " + row.description;
      const sale = await tx.grocerySaleInvoice.create({ data: { companyId, invoiceNumber: reference, date: row.transactionDate!, amount: Number(row.amount), paymentMethod: "KNET", inventoryCost: 0, notes: note.slice(0, 1000), createdById: session.id } });
      sales.push({ id: sale.id, date: sale.date, amount: Number(sale.amount) });
      imported++; if (wasDeleted) restored++;
    }
    await tx.groceryBankStatement.update({ where: { id: statement.id }, data: { importedCount: (previous?.importedCount ?? 0) + imported } });
    return { imported, duplicates, restored, skippedDeleted, statementId: statement.id, created: !previous, sales };
  });
  try { for (const sale of result.sales) await postKnetRevenue(companyId, session.id, sale.id, sale.date, sale.amount); }
  catch (error) {
    const ids = result.sales.map((sale) => sale.id);
    if (ids.length) await prisma.grocerySaleInvoice.deleteMany({ where: { id: { in: ids } } });
    if (result.created) await prisma.groceryBankStatement.delete({ where: { id: result.statementId } });
    else await prisma.groceryBankStatement.update({ where: { id: result.statementId }, data: { importedCount: { decrement: result.imported } } });
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "Unable to post KNET revenue" }, { status: 500 });
  }
  return NextResponse.json({ success: true, data: { imported: result.imported, duplicates: result.duplicates, restored: result.restored, skippedDeleted: result.skippedDeleted, statementId: result.statementId } });
}

