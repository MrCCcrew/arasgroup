import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { prisma } from "../lib/db";
import { initializeCompanyChart } from "../lib/accounting/company-chart";
import { GET, POST } from "../app/api/hr/temporary-permits/route";
import { GET as candidates } from "../app/api/hr/temporary-permits/candidates/route";
import { PATCH } from "../app/api/hr/temporary-permits/[permitId]/route";
import { GET as listEmployees } from "../app/api/hr/employees/route";
import { POST as createSalary } from "../app/api/hr/salaries/route";
import { POST as transfer } from "../app/api/hr/employees/[employeeId]/transfer/route";
import { regenerateNotifications } from "../lib/notifications";
import { permitsToRenew } from "../lib/hr/temporary-permits";
import { kuwaitToday, permitEndDate, permitStatus } from "../lib/hr/temporary-permit-dates";

/** Temporary-permit workers: dates, payroll like anyone else, renewal, ending, and who is refused. */
async function main() {
  const end = (start: string, months: number) => permitEndDate(new Date(start), months).toISOString().slice(0, 10);
  assert.equal(end("2026-01-01", 1), "2026-01-31"); assert.equal(end("2026-12-26", 1), "2027-01-25"); assert.equal(end("2026-12-26", 3), "2027-03-25"); assert.equal(end("2026-12-26", 6), "2027-06-25"); assert.equal(end("2026-12-26", 12), "2027-12-25");
  assert.equal(end("2026-01-31", 1), "2026-02-28"); assert.equal(end("2027-08-31", 6), "2028-02-29"); assert.equal(end("2028-02-29", 12), "2029-02-28");
  const at = (today: string, durationMonths = 1) => permitStatus({ startDate: new Date("2026-01-01"), endDate: new Date("2026-01-31"), durationMonths, endedAt: null }, new Date(today));
  assert.deepEqual(["2025-12-31", "2026-01-10", "2026-01-21", "2026-01-31", "2026-02-01"].map((d) => at(d)), ["UPCOMING", "ACTIVE", "EXPIRING", "EXPIRING", "EXPIRED"]);

  const [{ db }] = await prisma.$queryRaw<Array<{ db: string }>>`SELECT DATABASE() AS db`; assert.equal(db, "rashidgroup_test");
  const group = await prisma.group.findFirstOrThrow(); const user = await prisma.user.findFirstOrThrow({ select: { id: true } });
  const companyId = randomUUID(); const other = randomUUID(); const url = "http://localhost/api/test"; const today = kuwaitToday().toISOString().slice(0, 10); const shift = (n: number) => new Date(kuwaitToday().getTime() + n * 86400000).toISOString().slice(0, 10);
  const admin: Record<string, string> = { "content-type": "application/json", "x-user-id": user.id, "x-user-email": "permit-test@example.invalid", "x-user-superadmin": "true" };
  const outsider = { ...admin, "x-user-superadmin": "false" };
  const status = async (response: Response, expected: number) => { const body = await response.json(); assert.equal(response.status, expected, JSON.stringify(body)); return body; };
  let n = 0; const civil = () => String(290010100000 + ++n);
  const add = (values: object = {}, headers = admin) => POST(new NextRequest(url, { method: "POST", headers, body: JSON.stringify({ companyId, nameAr: "عامل مؤقت", civilId: civil(), type: "OTHER", salary: "150", sponsorFileNumber: "F-77", durationMonths: "3", startDate: today, ...values }) }));
  const act = (id: string, values: object, headers = admin) => PATCH(new NextRequest(url, { method: "PATCH", headers, body: JSON.stringify(values) }), { params: Promise.resolve({ permitId: id }) });
  const terms = { sponsorFileNumber: "F-78", durationMonths: 6 };
  const list = async () => (await status(await GET(new NextRequest(`${url}?companyId=${companyId}`, { headers: admin })), 200)).data as { id: string; employeeId: string; status: string; endDate: string; earlier: unknown[] }[];
  const payroll = async () => ((await status(await listEmployees(new NextRequest(`${url}?companyId=${companyId}&payrollScope=residency`, { headers: admin })), 200)).data as { id: string }[]).map((e) => e.id);
  try {
    await prisma.company.createMany({ data: [companyId, other].map((id) => ({ id, groupId: group.id, nameAr: "Permit test", type: "CONTRACTING" as const })) });
    await prisma.$transaction((tx) => initializeCompanyChart(tx, companyId, "CONTRACTING"));

    // A new worker is an ordinary employee with a permit, and is paid like one. The end date sent is ignored.
    const id = civil(); const first = (await status(await add({ civilId: id, endDate: "2099-01-01" }), 201)).data;
    assert.equal(first.endDate.slice(0, 10), end(today, 3));
    const worker = await prisma.employee.findUniqueOrThrow({ where: { id: first.employeeId } }); assert.equal(worker.civilId, id); assert.equal(Number(worker.baseSalary), 150); assert.equal(worker.joinDate?.toISOString().slice(0, 10), today);
    assert((await payroll()).includes(worker.id));
    const now = kuwaitToday(); await status(await createSalary(new NextRequest(url, { method: "POST", headers: admin, body: JSON.stringify({ companyId, month: now.getUTCMonth() + 1, year: now.getUTCFullYear(), payments: [{ employeeId: worker.id, baseAmount: 150 }] }) })), 201);

    // Bad input and people already known.
    for (const bad of [{ civilId: "123" }, { durationMonths: 2 }, { sponsorFileNumber: " " }, { salary: 0 }, { startDate: "2026-02-30" }, { type: "DRIVER" }, { nameAr: "" }]) await status(await add(bad), 400);
    await status(await add({ civilId: id, attachExisting: true }), 409);
    const regular = await prisma.employee.create({ data: { companyId, nameAr: "موظف قديم", type: "OTHER", civilId: civil(), isActive: false } });
    assert.deepEqual((await status(await add({ civilId: regular.civilId }), 409)).existing, { nameAr: "موظف قديم", isActive: false });
    assert.equal((await status(await add({ civilId: regular.civilId, attachExisting: true }), 201)).data.employeeId, regular.id); assert.equal((await prisma.employee.findUniqueOrThrow({ where: { id: regular.id } })).isActive, true);
    const elsewhere = await prisma.employee.create({ data: { companyId: other, nameAr: "في شركة تانية", type: "OTHER", civilId: civil() } }); await status(await add({ civilId: elsewhere.civilId, attachExisting: true }), 409);
    await status(await add({}, outsider), 403); await status(await act(first.id, { action: "END", date: today, staysEmployed: false }, outsider), 403);

    // Renewing starts after the current permit, keeps it as history, and happens once.
    await status(await act(first.id, { action: "RENEW", ...terms, startDate: end(today, 3) }), 400);
    const next = new Date(Date.parse(end(today, 3)) + 86400000).toISOString().slice(0, 10);
    const both = await Promise.all([1, 2].map(() => act(first.id, { action: "RENEW", ...terms, startDate: next }))); assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    const renewed = (await list()).find((row) => row.employeeId === worker.id)!; assert.equal(renewed.endDate, end(next, 6)); assert.equal(renewed.earlier.length, 1); assert.equal(renewed.status, "ACTIVE");
    await status(await act(first.id, { action: "EDIT", ...terms, startDate: today }), 409); await status(await act(renewed.id, { action: "EDIT", ...terms, startDate: today }), 400);
    await status(await act(renewed.id, { action: "EDIT", ...terms, durationMonths: 12, startDate: next }), 200); assert.equal((await list()).find((row) => row.id === renewed.id)!.endDate, end(next, 12));

    // Alerts: only permits close to their end or past it, and nobody who left.
    const old = (await status(await add({ startDate: shift(-100) }), 201)).data; const soon = (await status(await add({ startDate: shift(-25), durationMonths: 1 }), 201)).data; await status(await add({ startDate: shift(-5), durationMonths: 1 }), 201);
    assert.deepEqual((await permitsToRenew([companyId])).map((p) => p.id), [old.id, soon.id]); assert.equal((await list()).find((row) => row.id === old.id)!.status, "EXPIRED");

    await regenerateNotifications(); const sent = await prisma.notification.findMany({ where: { companyId, type: "TEMPORARY_PERMIT_EXPIRY" }, select: { severity: true } }); assert.deepEqual(sent.map((row) => row.severity).sort(), ["DANGER", "WARNING"]);

    // Moving to another company waits for the permit to be closed.
    const move = () => transfer(new NextRequest(url, { method: "POST", headers: admin, body: JSON.stringify({ toCompanyId: other, date: today, serviceMode: "NEW" }) }), { params: Promise.resolve({ employeeId: soon.employeeId }) });
    await status(await move(), 409);
    await status(await act(soon.id, { action: "END", date: shift(1), staysEmployed: true }), 400); await status(await act(soon.id, { action: "END", date: today }), 400);
    await status(await act(soon.id, { action: "END", date: today, staysEmployed: true }), 200); assert((await payroll()).includes(soon.employeeId)); await status(await move(), 200);
    await status(await act(old.id, { action: "END", date: today, staysEmployed: false }), 200); assert(!(await payroll()).includes(old.employeeId)); assert.deepEqual(await permitsToRenew([companyId]), []); await status(await act(old.id, { action: "RENEW", ...terms, startDate: today }), 409);

    // Inside the group: residency on one license, work on another; payroll stays put and the licenses follow the permit.
    const license = (values: { companyId: string; licenseNumber: string; fileNumber?: string; status?: string }) => prisma.license.create({ data: { commercialNameAr: values.licenseNumber, ...values } });
    const main = await license({ companyId, licenseNumber: "M", fileNumber: "F-MAIN" }), branch = await license({ companyId, licenseNumber: "B" }), away = await license({ companyId: other, licenseNumber: "O", fileNumber: "F-OTHER" }), cancelled = await license({ companyId, licenseNumber: "C", status: "CANCELLED" });
    const person = (company: string, residencyLicenseId: string | null) => prisma.employee.create({ data: { companyId: company, nameAr: "من المجموعة", type: "OTHER", civilId: civil(), baseSalary: 200, licenseId: residencyLicenseId, residencyLicenseId, workPermitLicenseId: residencyLicenseId } });
    const here = await person(companyId, main.id), guest = await person(other, away.id), unknown = await person(companyId, null), noFile = await person(companyId, branch.id);
    const issue = (employeeId: string, workLicenseId: string, values: object = {}, headers = admin) => POST(new NextRequest(url, { method: "POST", headers, body: JSON.stringify({ source: "GROUP", companyId, employeeId, workLicenseId, durationMonths: 6, startDate: today, sponsorFileNumber: "typed", ...values }) }));
    const licensesOf = async (id: string) => { const e = await prisma.employee.findUniqueOrThrow({ where: { id } }); return [e.licenseId, e.residencyLicenseId, e.workPermitLicenseId, e.companyId]; };
    const offered = async () => (await status(await candidates(new NextRequest(`${url}?companyId=${companyId}`, { headers: admin })), 200)).data as { people: { id: string; here: boolean }[]; companies: { id: string; licenses: { id: string }[] }[] };
    const places = (await offered()).companies; assert.equal(places[0].id, companyId); assert.deepEqual(places[0].licenses.map((l) => l.id).sort(), [main.id, branch.id].sort()); assert.deepEqual(places.find((c) => c.id === other)!.licenses.map((l) => l.id), [away.id]); const names = (await offered()).people.map((p) => p.id); assert(names.includes(here.id) && names.includes(guest.id) && !names.includes(unknown.id));
    for (const [who, where] of [[here.id, main.id], [here.id, cancelled.id], [here.id, away.id], [unknown.id, branch.id], [noFile.id, main.id]]) await status(await issue(who, where), 400);
    await status(await issue(here.id, branch.id, {}, outsider), 403);
    const two = await Promise.all([issue(here.id, branch.id), issue(here.id, branch.id)]); assert.deepEqual(two.map((r) => r.status).sort(), [201, 409]);
    const mine = (await list()).find((row) => row.employeeId === here.id)! as unknown as { id: string; sponsorFileNumber: string; payroll: unknown }; assert.equal(mine.sponsorFileNumber, "F-MAIN"); assert.equal(mine.payroll, null);
    assert.deepEqual(await licensesOf(here.id), [branch.id, main.id, branch.id, companyId]); assert(!(await offered()).people.some((p) => p.id === here.id));
    const visiting = (await status(await issue(guest.id, main.id, { startDate: shift(-20), durationMonths: 1 }), 201)).data; assert.deepEqual(await licensesOf(guest.id), [away.id, away.id, main.id, other]);
    const theirs = (await status(await GET(new NextRequest(`${url}?companyId=${other}`, { headers: admin })), 200)).data as { employeeId: string; worksIn: string | null; payroll: unknown; residencyCanMove: boolean }[]; assert.deepEqual(theirs.map((row) => [row.employeeId, row.worksIn, row.payroll, row.residencyCanMove]), [[guest.id, "Permit test", null, false]]);
    assert(!(await payroll()).includes(guest.id)); assert.equal(((await list()).find((row) => row.employeeId === guest.id) as unknown as { payroll: { companyId: string } }).payroll.companyId, other);
    assert.deepEqual((await permitsToRenew([companyId])).map((p) => p.id), [visiting.id]); assert.deepEqual(await permitsToRenew([other]), []);
    await status(await transfer(new NextRequest(url, { method: "POST", headers: admin, body: JSON.stringify({ toCompanyId: companyId, date: today, serviceMode: "NEW" }) }), { params: Promise.resolve({ employeeId: guest.id }) }), 409);
    await status(await act(visiting.id, { action: "RENEW", ...terms, startDate: new Date(Date.parse(visiting.endDate) + 86400000).toISOString().slice(0, 10) }), 200);
    const again = (await list()).find((row) => row.employeeId === guest.id)! as unknown as { id: string; sponsorFileNumber: string; workLicense: { licenseNumber: string } }; assert.equal(again.sponsorFileNumber, "F-OTHER"); assert.equal(again.workLicense.licenseNumber, "M");
    await status(await act(visiting.id, { action: "END", date: today, staysEmployed: true }), 409); const wide = (await status(await issue(guest.id, branch.id), 409)); assert(wide.error);
    const current = await prisma.temporaryWorkPermit.findUniqueOrThrow({ where: { id: again.id } }); await prisma.temporaryWorkPermit.update({ where: { id: again.id }, data: { startDate: new Date(today) } }); assert(current);
    await status(await act(again.id, { action: "END", date: today, staysEmployed: true, residencyMoved: true }), 400); await status(await act(again.id, { action: "END", date: today, staysEmployed: true }), 200); assert.deepEqual(await licensesOf(guest.id), [away.id, away.id, away.id, other]); assert.equal((await prisma.employee.findUniqueOrThrow({ where: { id: guest.id } })).isActive, true);
    await status(await act(mine.id, { action: "END", date: today, staysEmployed: true, residencyMoved: true }), 200); assert.deepEqual(await licensesOf(here.id), [branch.id, branch.id, branch.id, companyId]);
    console.log("temporary permits: all checks passed");
  } finally {
    const where = { companyId: { in: [companyId, other] } };
    await prisma.auditLog.deleteMany({ where }); await prisma.notification.deleteMany({ where }); await prisma.temporaryWorkPermit.deleteMany({ where }); await prisma.employeeTransfer.deleteMany({ where: { fromCompanyId: companyId } });
    const batches = (await prisma.salaryBatch.findMany({ where, select: { id: true } })).map((b) => b.id); await prisma.salaryItem.deleteMany({ where: { batchId: { in: batches } } }); await prisma.salaryPayment.deleteMany({ where: { batchId: { in: batches } } }); await prisma.salaryBatch.deleteMany({ where });
    await prisma.journalEntry.deleteMany({ where }); await prisma.employee.deleteMany({ where }); await prisma.license.deleteMany({ where }); await prisma.company.deleteMany({ where: { id: { in: [companyId, other] } } }); await prisma.$disconnect();
  }
}
main().catch((error) => { console.error(error); process.exit(1); });
