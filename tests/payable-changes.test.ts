import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { S3Client } from "@aws-sdk/client-s3";
import { NextRequest } from "next/server";
import { prisma } from "../lib/db";
import { initializeCompanyChart } from "../lib/accounting/company-chart";
import { createJournalEntry, getCurrentFiscalYear, postJournalEntry } from "../lib/accounting/journal-engine";
import { DELETE, GET, PATCH } from "../app/api/companies/[companyId]/grocery/payables/route";
import { DELETE as removeRecord, PATCH as patchRecord, POST as addRecord } from "../app/api/companies/[companyId]/grocery/submissions/route";
import { postRetailEntry } from "../lib/retail/posting";

/** Editing and deleting credit invoices and settlements must keep the payable and the ledger equal. */
async function main() {
  const [{ db }] = await prisma.$queryRaw<Array<{ db: string }>>`SELECT DATABASE() AS db`;
  assert.equal(db, "rashidgroup_test");
  const group = await prisma.group.findFirstOrThrow();
  const user = await prisma.user.findFirstOrThrow({ select: { id: true } });
  const companyId = randomUUID(); const otherId = randomUUID();
  const admin = { "x-user-id": user.id, "x-user-email": "payable-test@example.invalid", "x-user-superadmin": "true" };
  const employee = { ...admin, "x-user-superadmin": "false", "x-user-roles": JSON.stringify([{ name: "GROCERY_EMPLOYEE", companyId }]), "x-user-companies": JSON.stringify([companyId]), "x-user-company-access": JSON.stringify([{ companyId, canView: true, canCreate: true, canEdit: false, canDelete: false, canApprove: false }]) };
  const ctx = (id = companyId) => ({ params: Promise.resolve({ companyId: id }) });
  const url = "http://localhost/api/test";
  const patch = (values: Record<string, string>, headers: Record<string, string> = admin, id?: string) => { const body = new FormData(); for (const [k, v] of Object.entries(values)) body.set(k, v); return PATCH(new NextRequest(url, { method: "PATCH", headers, body }), ctx(id)); };
  const remove = (kind: string, recordId: string, headers: Record<string, string> = admin, id?: string) => DELETE(new NextRequest(url, { method: "DELETE", headers, body: JSON.stringify({ kind, id: recordId }) }), ctx(id));
  const status = async (response: Response, expected: number) => { const body = await response.json(); assert.equal(response.status, expected, JSON.stringify(body)); return body; };
  const balance = async (code: string) => { const sum = await prisma.journalEntryLine.aggregate({ where: { account: { companyId, code }, journalEntry: { status: "POSTED", isDeleted: false } }, _sum: { debit: true, credit: true } }); return Number(sum._sum.debit ?? 0) - Number(sum._sum.credit ?? 0); };
  const near = (a: number, b: number, what: string) => assert(Math.abs(a - b) < 0.0005, `${what}: ${a} != ${b}`);
  const ledger = async (stock: number, payable: number, cash: number, bank: number) => { near(await balance("1066"), stock, "stock"); near(await balance("2030"), -payable, "payable"); near(await balance("1000"), -cash, "cash"); near(await balance("1010"), -bank, "bank"); };
  const outstanding = async (id: string) => Number((await prisma.groceryPurchaseInvoice.findUniqueOrThrow({ where: { id } })).outstandingAmount);
  const account = async (code: string) => (await prisma.chartOfAccount.findUniqueOrThrow({ where: { companyId_code: { companyId, code } } })).id;
  const book = async (refId: string, debit: string, credit: string, amount: number, date: string, refModule = "grocery-payable") => {
    const entry = await createJournalEntry({ companyId, fiscalYearId: await getCurrentFiscalYear(companyId), date: new Date(date), descriptionAr: "test", type: "GENERAL", refModule, refId, isAutomatic: true, createdById: user.id, lines: [{ accountId: await account(debit), debit: amount, credit: 0 }, { accountId: await account(credit), debit: 0, credit: amount }] });
    await postJournalEntry(entry.id, user.id);
  };
  const addInvoice = async (invoiceNumber: string, amount: number, module?: string) => { const i = await prisma.groceryPurchaseInvoice.create({ data: { companyId, invoiceNumber, supplierName: "مورد", date: new Date("2026-11-26"), amount, outstandingAmount: amount, paymentMethod: "CREDIT", fileUrl: "/old.pdf", createdById: user.id } }); await book(i.id, "1066", "2030", amount, "2026-11-26", module); return i.id; };
  const settle = async (purchaseInvoiceId: string, amount: number) => { const s = await prisma.groceryPurchaseSettlement.create({ data: { companyId, purchaseInvoiceId, date: new Date("2026-12-02"), amount, paymentMethod: "CASH", createdById: user.id } }); await prisma.groceryPurchaseInvoice.update({ where: { id: purchaseInvoiceId }, data: { outstandingAmount: { decrement: amount } } }); await book(s.id, "2030", "1000", amount, "2026-12-02"); return s.id; };

  try {
    await prisma.company.createMany({ data: [companyId, otherId].map((id) => ({ id, groupId: group.id, nameAr: "Payables test", type: "TOBACCO_SHISHA" as const })) });
    await prisma.$transaction((tx) => initializeCompanyChart(tx, companyId, "TOBACCO_SHISHA"));
    const invoice = (id: string, values: Record<string, string> = {}) => ({ kind: "INVOICE", id, supplierName: "مورد", invoiceNumber: "A1", date: "2026-11-26", amount: "100", ...values });
    const settlement = (id: string, values: Record<string, string> = {}) => ({ kind: "SETTLEMENT", id, date: "2026-12-02", amount: "40", paymentMethod: "CASH", ...values });

    const a = await addInvoice("A1", 100); const b = await addInvoice("B1", 50);
    await ledger(150, 150, 0, 0);

    // Details only: no new journal. Then the amount, twice in a row (the second must not pick the reversal).
    const entries = await prisma.journalEntry.count({ where: { companyId } });
    await status(await patch(invoice(a, { supplierName: "مورد جديد", notes: "ملاحظة" })), 200);
    assert.equal(await prisma.journalEntry.count({ where: { companyId } }), entries);
    const renamed = await prisma.groceryPurchaseInvoice.findUniqueOrThrow({ where: { id: a } }); assert.equal(renamed.supplierName, "مورد جديد"); assert.equal(renamed.fileUrl, "/old.pdf");
    await status(await patch(invoice(a, { amount: "120.5" })), 200); await ledger(170.5, 170.5, 0, 0); near(await outstanding(a), 120.5, "outstanding");
    await status(await patch(invoice(a, { amount: "110" })), 200); await ledger(160, 160, 0, 0);
    await status(await patch(invoice(a, { amount: "100", date: "2026-11-20" })), 200); await ledger(150, 150, 0, 0);
    await status(await patch(invoice(a, { amount: "100", date: "2026-11-26" })), 200);

    // A used number is refused and changes nothing.
    await status(await patch(invoice(a, { invoiceNumber: "B1", amount: "999" })), 409); await ledger(150, 150, 0, 0); near(await outstanding(a), 100, "outstanding");

    // Settlements: the invoice can't go below what is paid nor be deleted while paid.
    const s = await settle(a, 40); await ledger(150, 110, 40, 0);
    await status(await patch(invoice(a, { amount: "39.999" })), 400); await status(await remove("INVOICE", a), 409);
    await status(await patch(invoice(a, { amount: "90" })), 200); near(await outstanding(a), 50, "outstanding"); await ledger(140, 100, 40, 0);
    await status(await patch(settlement(s, { amount: "90.001" })), 400); near(await outstanding(a), 50, "outstanding");
    await status(await patch(settlement(s, { amount: "90" })), 200); near(await outstanding(a), 0, "outstanding"); await ledger(140, 50, 90, 0);
    await status(await patch(settlement(s, { amount: "30", paymentMethod: "KNET" })), 200); near(await outstanding(a), 60, "outstanding"); await ledger(140, 110, 0, 30);
    await status(await patch(settlement(s, { amount: "30", paymentMethod: "LINK" })), 200); await ledger(140, 110, 0, 30);

    // A closed year blocks changes, and nothing moves.
    await prisma.fiscalYear.updateMany({ where: { companyId }, data: { isLocked: true } });
    await status(await patch(invoice(a, { amount: "95" })), 409); await status(await remove("SETTLEMENT", s), 409); await status(await remove("INVOICE", b), 409); near(await outstanding(a), 60, "outstanding");
    await prisma.fiscalYear.updateMany({ where: { companyId }, data: { isLocked: false } });

    // Only the office of this company may change records.
    await status(await patch(invoice(a), employee), 403); await status(await remove("SETTLEMENT", s, employee), 403);
    await status(await patch(invoice(a), admin, otherId), 404); await status(await remove("INVOICE", b, admin, otherId), 404);
    assert.deepEqual((await status(await GET(new NextRequest(url, { headers: admin }), ctx()), 200)).can, { edit: true, delete: true });
    assert.deepEqual((await status(await GET(new NextRequest(url, { headers: employee }), ctx()), 200)).can, { edit: false, delete: false });

    // Two edits at the same moment: at most one lands, and the ledger still matches the invoice.
    await Promise.all([patch(invoice(a, { amount: "70" })), patch(invoice(a, { amount: "80" }))]);
    const current = await prisma.groceryPurchaseInvoice.findUniqueOrThrow({ where: { id: a } }); await ledger(Number(current.amount) + 50, Number(current.amount) + 50 - 30, 0, 30);

    // Deleting everything brings every account back to zero, also for operations-page records.
    await status(await remove("SETTLEMENT", s), 200); near(await outstanding(a), Number(current.amount), "outstanding"); await status(await remove("SETTLEMENT", s), 404);
    const c = await addInvoice("C1", 25, "grocery");
    await status(await patch(invoice(c, { invoiceNumber: "C1", amount: "20" })), 200); near(await outstanding(c), 20, "outstanding");
    for (const id of [a, b, c]) await status(await remove("INVOICE", id), 200);
    await ledger(0, 0, 0, 0); assert.equal(await prisma.groceryPurchaseInvoice.count({ where: { companyId } }), 0);
    assert.equal(await prisma.auditLog.count({ where: { companyId, action: "DELETE_CREDIT_INVOICE" } }), 3);

    // The operations page follows the same rules for credit invoices, and repeated edits stay balanced.
    const editRecord = (id: string, values: object) => patchRecord(new NextRequest(url, { method: "PATCH", headers: admin, body: JSON.stringify({ id, kind: "PURCHASE", date: "2026-11-26", ...values }) }), ctx());
    const removeOps = (id: string) => removeRecord(new NextRequest(url, { method: "DELETE", headers: admin, body: JSON.stringify({ kind: "PURCHASE", id }) }), ctx());
    const d = await addInvoice("D1", 60); const paidPart = await settle(d, 10);
    await status(await removeOps(d), 409); await status(await editRecord(d, { reference: "D1", amount: 60, paymentMethod: "CASH" }), 500);
    await status(await editRecord(d, { reference: "D1", amount: 80, paymentMethod: "CREDIT" }), 200); near(await outstanding(d), 70, "outstanding"); await ledger(80, 70, 10, 0);
    await status(await remove("SETTLEMENT", paidPart), 200);
    await status(await editRecord(d, { reference: "D1", amount: 75, paymentMethod: "CASH" }), 200); near(await outstanding(d), 0, "outstanding"); await ledger(75, 0, 75, 0);
    await status(await removeOps(d), 200); await ledger(0, 0, 0, 0);
    const e = await prisma.groceryPurchaseInvoice.create({ data: { companyId, invoiceNumber: "E1", date: new Date("2026-11-26"), amount: 10, paymentMethod: "CASH", createdById: user.id } });
    await postRetailEntry({ companyId, userId: user.id, date: e.date, kind: "PURCHASE", amount: 10, paymentMethod: "CASH", refId: e.id });
    for (const amount of [20, 30, 40, 50]) { await status(await editRecord(e.id, { reference: "E1", amount, paymentMethod: "CASH" }), 200); await ledger(amount, 0, amount, 0); }
    await status(await removeOps(e.id), 200); await ledger(0, 0, 0, 0);
    // A purchase switched to credit is owed in full, and going back to paid clears the balance.
    const g = await prisma.groceryPurchaseInvoice.create({ data: { companyId, invoiceNumber: "G1", date: new Date("2026-11-26"), amount: 12, paymentMethod: "CASH", createdById: user.id } });
    await postRetailEntry({ companyId, userId: user.id, date: g.date, kind: "PURCHASE", amount: 12, paymentMethod: "CASH", refId: g.id });
    await status(await editRecord(g.id, { reference: "G1", amount: 14, paymentMethod: "CREDIT" }), 200); near(await outstanding(g.id), 14, "outstanding"); await ledger(14, 14, 0, 0);
    await status(await editRecord(g.id, { reference: "G1", amount: 14, paymentMethod: "CASH" }), 200); near(await outstanding(g.id), 0, "outstanding");
    await status(await removeOps(g.id), 200); await ledger(0, 0, 0, 0);
    // Recording a purchase from the operations page (salon sales aside, a document is required, so storage is stubbed).
    const record = async (reference: string, paymentMethod: string) => { const form = new FormData(); for (const [k, v] of Object.entries({ kind: "PURCHASE", date: "2026-11-26", reference, amount: "33", paymentMethod })) form.set(k, v); form.set("file", new File(["x"], "x.pdf", { type: "application/pdf" })); return (await status(await addRecord(new NextRequest(url, { method: "POST", headers: admin, body: form }), ctx()), 201)).data.id as string; };
    const realSend = S3Client.prototype.send; S3Client.prototype.send = (async () => ({})) as typeof realSend;
    try {
      const h1 = await record("H1", "CREDIT"); const h2 = await record("H2", "CASH");
      near(await outstanding(h1), 33, "outstanding"); near(await outstanding(h2), 0, "outstanding"); await ledger(66, 33, 33, 0);
      await status(await removeOps(h1), 200); await status(await removeOps(h2), 200); await ledger(0, 0, 0, 0);
    } finally { S3Client.prototype.send = realSend; }
    const f = await addInvoice("F1", 15); await status(await removeOps(f), 200); await ledger(0, 0, 0, 0);
    console.log("payable changes: all checks passed");
  } finally {
    await prisma.auditLog.deleteMany({ where: { companyId } });
    await prisma.journalEntry.deleteMany({ where: { companyId } });
    await prisma.company.deleteMany({ where: { id: { in: [companyId, otherId] } } });
    await prisma.$disconnect();
  }
}
main().catch((error) => { console.error(error); process.exit(1); });
