import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { prisma } from "../lib/db";
import { initializeCompanyChart } from "../lib/accounting/company-chart";
import { GET, POST } from "../app/api/hr/employees/[employeeId]/transfer/route";
import { PATCH as editEmployee } from "../app/api/hr/employees/[employeeId]/route";
import { GET as listEmployees } from "../app/api/hr/employees/route";
import { POST as recordIndemnity } from "../app/api/hr/end-of-service/route";
import { GET as previewIndemnity } from "../app/api/hr/end-of-service/preview/route";
import { POST as createSalary } from "../app/api/hr/salaries/route";

/** A paper-only license change keeps the payroll company; a transfer moves it and leaves the past alone. */
async function main() {
  const [{ db }] = await prisma.$queryRaw<Array<{ db: string }>>`SELECT DATABASE() AS db`;
  assert.equal(db, "rashidgroup_test");
  const group = await prisma.group.findFirstOrThrow(); const user = await prisma.user.findFirstOrThrow({ select: { id: true } });
  const [from, to, wash] = [randomUUID(), randomUUID(), randomUUID()]; const companies = [from, to, wash];
  const admin: Record<string, string> = { "content-type": "application/json", "x-user-id": user.id, "x-user-email": "transfer-test@example.invalid", "x-user-superadmin": "true" };
  const grant = (companyId: string) => ({ companyId, canView: true, canCreate: true, canUpdate: true, canDelete: true, canApprove: true });
  const oneCompany = { ...admin, "x-user-superadmin": "false", "x-user-roles": JSON.stringify([{ name: "GROUP_OWNER", companyId: null }]), "x-user-companies": JSON.stringify([from]), "x-user-company-access": JSON.stringify([grant(from)]) };
  const url = "http://localhost/api/test"; const ctx = (employeeId: string) => ({ params: Promise.resolve({ employeeId }) });
  const status = async (response: Response, expected: number) => { const body = await response.json(); assert.equal(response.status, expected, JSON.stringify(body)); return body; };
  const move = (id: string, values: object = {}, headers = admin) => POST(new NextRequest(url, { method: "POST", headers, body: JSON.stringify({ toCompanyId: to, date: "2026-12-01", serviceMode: "SPLIT", ...values }) }), ctx(id));
  const plan = async (id: string, target = to) => (await status(await GET(new NextRequest(`${url}?toCompanyId=${target}`, { headers: admin }), ctx(id)), 200)).data as { blockers: string[]; notes: string[] };
  const edit = (id: string, values: object) => editEmployee(new NextRequest(url, { method: "PATCH", headers: admin, body: JSON.stringify(values) }), ctx(id));
  const payroll = async (companyId: string) => ((await status(await listEmployees(new NextRequest(`${url}?companyId=${companyId}&payrollScope=residency`, { headers: admin })), 200)).data as { id: string }[]).map((e) => e.id);
  const salary = (companyId: string, employeeId: string, month: number) => createSalary(new NextRequest(url, { method: "POST", headers: admin, body: JSON.stringify({ companyId, month, year: 2026, payments: [{ employeeId, baseAmount: 200 }] }) }));
  const get = (id: string) => prisma.employee.findUniqueOrThrow({ where: { id } });

  try {
    await prisma.company.createMany({ data: [{ id: from, type: "CONTRACTING" as const }, { id: to, type: "CONTRACTING" as const }, { id: wash, type: "CAR_WASH" as const }].map((c) => ({ ...c, groupId: group.id, nameAr: `Transfer ${c.type}` })) });
    for (const id of [from, to]) await prisma.$transaction((tx) => initializeCompanyChart(tx, id, "CONTRACTING"));
    const license = (companyId: string, licenseNumber: string) => prisma.license.create({ data: { companyId, licenseNumber, commercialNameAr: licenseNumber } });
    const [oldLicense, newLicense] = [await license(from, "L-old"), await license(to, "L-new")];
    await prisma.employeePosition.createMany({ data: [from, to].map((companyId) => ({ companyId, nameAr: "مشرف" })) });
    const oldPosition = await prisma.employeePosition.findFirstOrThrow({ where: { companyId: from } });
    const person = (values: object = {}) => prisma.employee.create({ data: { companyId: from, nameAr: "موظف", type: "OFFICE_EMPLOYEE", licenseId: oldLicense.id, residencyLicenseId: oldLicense.id, workPermitLicenseId: oldLicense.id, positionId: oldPosition.id, civilId: randomUUID().slice(0, 12), ...values } });

    // Paper only: another company's license is accepted, and the salary company does not change.
    const paper = await person();
    await status(await edit(paper.id, { licenseId: newLicense.id, residencyLicenseId: newLicense.id }), 200);
    assert.equal((await get(paper.id)).companyId, from); assert((await payroll(from)).includes(paper.id)); assert(!(await payroll(to)).includes(paper.id));
    await status(await edit(paper.id, { licenseId: "missing" }), 400);

    // Full move, after a finished salary in the old company.
    const worker = await person(); const file = await prisma.attachment.create({ data: { companyId: from, entityType: "EMPLOYEE", entityId: worker.id, refId: worker.id, refModule: "EMPLOYEE:PASSPORT", fileName: "a", originalName: "a", fileType: "x", fileSize: 1, filePath: "a" } });
    const batch = (await status(await salary(from, worker.id, 11), 201)).data;
    assert.match((await plan(worker.id)).blockers.join(), /11\/2026/); await status(await move(worker.id), 409);
    await prisma.salaryBatch.update({ where: { id: batch.id }, data: { status: "PAID" } });
    const ready = await plan(worker.id); assert.deepEqual(ready.blockers, []); assert.match(ready.notes.join(), /11\/2026/);
    await status(await move(worker.id, { licenseId: oldLicense.id }), 400); await status(await move(worker.id, { moveResidency: true }), 400); await status(await move(worker.id, { date: "2999-01-01" }), 400); await status(await move(worker.id, { toCompanyId: from }), 400);
    assert.equal((await get(worker.id)).companyId, from);
    await status(await move(worker.id, { licenseId: newLicense.id, moveResidency: true, reason: "نقل" }), 200);
    const moved = await get(worker.id);
    assert.equal(moved.companyId, to); assert.equal(moved.licenseId, newLicense.id); assert.equal(moved.residencyLicenseId, newLicense.id); assert.equal(moved.workPermitLicenseId, oldLicense.id);
    assert.equal((await prisma.employeePosition.findUniqueOrThrow({ where: { id: moved.positionId! } })).companyId, to);
    assert.equal((await prisma.attachment.findUniqueOrThrow({ where: { id: file.id } })).companyId, to);
    assert((await payroll(to)).includes(worker.id)); assert(!(await payroll(from)).includes(worker.id));
    assert.equal((await prisma.salaryBatch.findUniqueOrThrow({ where: { id: batch.id }, include: { payments: true } })).payments.length, 1);
    await status(await salary(from, worker.id, 12), 400); await status(await salary(to, worker.id, 12), 201);
    const { history } = (await status(await GET(new NextRequest(url, { headers: admin }), ctx(worker.id)), 200)).data; assert.equal(history.length, 1); assert.equal(history[0].date, "2026-12-01"); assert.equal(history[0].serviceMode, "SPLIT");

    // Anything still open in the old company stops the move.
    const debtor = await person(); const advance = await prisma.employeeAdvance.create({ data: { companyId: from, employeeId: debtor.id, amount: 50, date: new Date("2026-11-01"), installments: { create: [{ year: 2027, month: 1, amount: 50 }] } } });
    await status(await move(debtor.id), 409); await prisma.employeeAdvance.update({ where: { id: advance.id }, data: { isCancelled: true } }); await status(await move(debtor.id), 200);
    const duplicate = await person(); await prisma.employee.create({ data: { companyId: to, nameAr: "نفس الرقم", type: "OFFICE_EMPLOYEE", civilId: duplicate.civilId } }); await status(await move(duplicate.id), 409);
    const washer = await person({ companyId: wash, type: "CAR_WASH_WORKER", positionId: null, licenseId: null, residencyLicenseId: null, workPermitLicenseId: null }); await status(await move(washer.id), 409);
    const outside = await person(); await status(await move(outside.id, { toCompanyId: wash }), 400);

    // End of service, 1500 days on a salary of 260 (10 a day): 1500 / 365 * 15 days = 616.438 in all.
    const preview = async (companyId: string, employeeId: string, lastWorkingDay: string, expected = 200) => status(await previewIndemnity(new NextRequest(`${url}?${new URLSearchParams({ companyId, employeeId, lastWorkingDay, terminationType: "TERMINATION" })}`, { headers: admin })), expected);
    const plus = (count: number) => new Date(Date.UTC(2020, 0, 1) + count * 86400000).toISOString().slice(0, 10);
    const veteran = () => person({ joinDate: new Date("2020-01-01T09:30:00Z"), baseSalary: 260 });
    const stayed = await person({ joinDate: new Date("2020-01-01"), baseSalary: 260 }); assert.equal((await preview(from, stayed.id, plus(1500))).data.netIndemnity, 616.438);
    await status(await move(stayed.id, { serviceMode: undefined }), 400); await status(await move(stayed.id, { date: "2019-12-31" }), 400); assert.equal((await get(stayed.id)).companyId, from);

    const shared = await veteran(); await status(await move(shared.id, { date: plus(1000), serviceMode: "SPLIT" }), 200);
    const [a, b] = [(await preview(from, shared.id, plus(1500))).data, (await preview(to, shared.id, plus(1500))).data];
    assert.equal(a.serviceDays, 1000); assert.equal(b.serviceDays, 500); assert.equal(a.netIndemnity, 410.959); assert.equal(b.netIndemnity, 205.479); assert.equal(a.total.netIndemnity, 616.438);
    await preview(wash, shared.id, plus(1500), 400); await preview(to, shared.id, plus(900), 400);
    const recorded = (await status(await recordIndemnity(new NextRequest(url, { method: "POST", headers: admin, body: JSON.stringify({ companyId: from, employeeId: shared.id, terminationType: "TERMINATION", lastWorkingDay: plus(1500) }) })), 201)).data;
    assert.equal(Number(recorded.netIndemnity), 410.959); assert.match(recorded.notes, /1000 يوم من 1500/);

    // A new service: the old company pays its own period on the salary of the move, the new one starts from zero.
    const fresh = await veteran(); await status(await move(fresh.id, { date: plus(1000), serviceMode: "NEW" }), 200); await prisma.employee.update({ where: { id: fresh.id }, data: { baseSalary: 520 } });
    const old = (await preview(from, fresh.id, plus(1500))).data; assert.equal(old.netIndemnity, 410.959); assert.equal(old.to.slice(0, 10), plus(1000)); assert.equal(old.endedOnTransfer, true);
    assert.equal((await preview(to, fresh.id, plus(1500))).data.netIndemnity, 410.959); await preview(to, fresh.id, plus(1300), 400);
    const left = (await status(await previewIndemnity(new NextRequest(`${url}?companyId=${from}`, { headers: admin })), 200)).data as { id: string }[]; assert(left.some((e) => e.id === fresh.id)); assert(!left.some((e) => e.id === stayed.id));
    // Moving back and sharing again: three stays, still one total.
    await status(await move(shared.id, { toCompanyId: from, date: plus(1200), serviceMode: "SPLIT" }), 200); await status(await move(shared.id, { date: plus(1100) }), 400);
    const [c, d] = [(await preview(from, shared.id, plus(1500))).data, (await preview(to, shared.id, plus(1500))).data]; assert.equal(c.serviceDays, 1300); assert.equal(d.serviceDays, 200); assert.equal(Math.round((c.netIndemnity + d.netIndemnity) * 1000), 616438);

    // Both companies must be open to the user; two moves at once end as one.
    await status(await move(outside.id, {}, oneCompany), 403); assert.equal((await get(outside.id)).companyId, from);
    const results = await Promise.all([move(outside.id), move(outside.id)]); assert.deepEqual(results.map((r) => r.status === 200).sort(), [false, true]);
    assert.equal(await prisma.auditLog.count({ where: { resourceId: outside.id, action: "TRANSFER_EMPLOYEE" } }), 1);
    console.log("employee transfer: all checks passed");
  } finally {
    const where = { companyId: { in: companies } };
    await prisma.auditLog.deleteMany({ where }); await prisma.attachment.deleteMany({ where });
    const batches = await prisma.salaryBatch.findMany({ where, select: { id: true } }); const inBatch = { batchId: { in: batches.map((b) => b.id) } };
    await prisma.salaryItem.deleteMany({ where: inBatch }); await prisma.salaryPayment.deleteMany({ where: inBatch }); await prisma.salaryBatch.deleteMany({ where });
    await prisma.employeeAdvanceInstallment.deleteMany({ where: { advance: where } }); await prisma.employeeAdvance.deleteMany({ where }); await prisma.journalEntry.deleteMany({ where });
    await prisma.endOfServiceCalc.deleteMany({ where }); await prisma.employeeTransfer.deleteMany({ where: { fromCompanyId: { in: companies } } });
    await prisma.employee.deleteMany({ where }); await prisma.employeePosition.deleteMany({ where }); await prisma.license.deleteMany({ where });
    await prisma.company.deleteMany({ where: { id: { in: companies } } }); await prisma.$disconnect();
  }
}
main().catch((error) => { console.error(error); process.exit(1); });
