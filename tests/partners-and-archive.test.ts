import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { prisma } from "../lib/db";
import { middleware } from "../middleware";
import { initializeCompanyChart } from "../lib/accounting/company-chart";
import { companyTypeAllowsModule } from "../lib/auth/permissions";
import { managersArchive } from "../lib/archive/managers-archive";
import { companyOwnership, companyPartnership, partnershipProblems, ultimateOwners } from "../lib/companies/partners";
import { GET as archiveFile } from "../app/api/companies/[companyId]/managers-archive/route";
import { POST as openAccounts } from "../app/api/companies/[companyId]/partners/route";
import { POST as saveContract } from "../app/api/licenses/[licenseId]/establishment-contract/route";

/** The managers section is closed but its records survive; partners come from the registered contract. */
async function main() {
  const [{ db }] = await prisma.$queryRaw<Array<{ db: string }>>`SELECT DATABASE() AS db`; assert.equal(db, "rashidgroup_test");
  for (const type of ["GENERAL_TRADING", "TRADING", "TRADING_CONTRACTING", "CONTRACTING", "OTHER", "HOLDING", undefined]) assert.equal(companyTypeAllowsModule(type, "INVESTORS"), false);
  const through = (method: string, path: string) => middleware(new NextRequest(`http://localhost${path}`, { method, headers: { cookie: "rashid_erp_session=x" } }));
  for (const [method, path] of [["POST", "/api/investors"], ["DELETE", "/api/investors/claims/1"], ["POST", "/api/managers/charges"], ["POST", "/api/import-export/investors"]]) assert.equal((await through(method, path)).status, 410, `${method} ${path}`);
  for (const [method, path] of [["GET", "/api/investors"], ["POST", "/api/accounting/payments"], ["POST", "/api/accounting/receipts"], ["POST", "/api/import-export/investor-employees"]]) assert.notEqual((await through(method, path)).status, 410, `${method} ${path}`);

  const ok = { contractDate: new Date(), fileUrl: "x", partners: [{ nameAr: "أ", civilId: "280010100011", sharePercent: "51", nationality: "KW", partnerCompanyId: null, isDirector: true }, { nameAr: "ب", civilId: "280010100022", sharePercent: "49", nationality: "OTHER", partnerCompanyId: null, isDirector: false }] };
  assert.deepEqual(partnershipProblems(ok), []);
  const changed = (index: number, values: object) => partnershipProblems({ ...ok, partners: ok.partners.map((p, i) => (i === index ? { ...p, ...values } : p)) });
  assert.equal(changed(0, { sharePercent: "50" }).length, 1); assert.equal(changed(0, { nationality: "OTHER" }).length, 1); assert.equal(changed(1, { civilId: "123" }).length, 1); assert.equal(changed(1, { civilId: "280010100011" }).length, 1); assert.equal(changed(1, { nationality: null }).length, 1);
  assert.equal(partnershipProblems({ ...ok, fileUrl: null, contractDate: null }).length, 2); assert.equal(partnershipProblems(null).length, 1);

  assert.equal(changed(0, { isDirector: false }).length, 1); assert.deepEqual(partnershipProblems({ ...ok, partners: ok.partners.map((p) => ({ ...p, isDirector: false })) }, "مدير من بره"), []);
  assert.deepEqual(changed(1, { partnerCompanyId: "w", civilId: null, nationality: null }), []); assert.equal(changed(1, { partnerCompanyId: "EXTERNAL", civilId: "" }).length, 1);
  const person = (nameAr: string, sharePercent: string, civilId: string) => ({ nameAr, civilId, sharePercent, nationality: "KW", partnerCompanyId: null }); const firm = (id: string, sharePercent: string) => ({ nameAr: id, civilId: null, sharePercent, nationality: null, partnerCompanyId: id });
  const names = new Map([["w", "الوادي"], ["b", "بيرجن"], ["x", "س"]]); const a = "280010100011", c = "280010100022";
  // 40% through w (60% of it) + 20% through b (100% of w's 60%) + 10% directly = 24 + 12 + 10
  const seen = ultimateOwners("x", new Map([["x", [firm("w", "40"), firm("b", "20"), person("أ", "10", a), person("ج", "30", c)]], ["w", [person("أ", "60", a), person("ج", "40", c)]], ["b", [firm("w", "100")]]]), names);
  assert.deepEqual(seen.owners.map((o) => [o.nameAr, o.percent, o.through.length]), [["ج", 54, 2], ["أ", 46, 2]]); assert.deepEqual(seen.gaps, []);
  assert.equal(ultimateOwners("w", new Map([["w", [firm("b", "100")]], ["b", [firm("w", "100")]]]), names).gaps.length, 1); assert.equal(ultimateOwners("w", new Map([["w", [firm("b", "100")]]]), names).gaps.length, 1);

  const group = await prisma.group.findFirstOrThrow(); const user = await prisma.user.findFirstOrThrow({ select: { id: true } });
  const owned = randomUUID(), companyId = randomUUID(), investorId = randomUUID(), licenseId = randomUUID();
  const headers = { "content-type": "application/json", "x-user-id": user.id, "x-user-email": "partners@example.invalid", "x-user-superadmin": "true" };
  const request = (method: string, body?: object, extra: object = {}) => new NextRequest("http://localhost/api/test", { method, headers: { ...headers, ...extra }, ...(body ? { body: JSON.stringify(body) } : {}) });
  try {
    await prisma.company.create({ data: { id: companyId, groupId: group.id, nameAr: "Partners test", type: "GENERAL_TRADING" } });
    await prisma.$transaction((tx) => initializeCompanyChart(tx, companyId, "GENERAL_TRADING"));
    await prisma.investor.create({ data: { id: investorId, nameAr: "مسؤول قديم", companies: { connect: { id: companyId } } } });
    await prisma.license.create({ data: { id: licenseId, companyId, licenseNumber: `T-${companyId.slice(0, 8)}`, commercialNameAr: "Partners test", isMainLicense: true } });
    await prisma.investorAccountAgreement.create({ data: { companyId, investorId, titleAr: "رسوم", chargeCategory: "MONTHLY_FEE", claimType: "ADMIN_FEE", billingCycle: "MONTHLY", amount: "75" } });
    await prisma.investorClaim.create({ data: { companyId, investorId, type: "RENT", descriptionAr: "إيجار", claimDate: new Date("2026-05-01"), lines: { create: { descriptionAr: "x", collectedAmount: "120.500", actualAmount: "100" } } } });
    const sheets = Object.fromEntries((await managersArchive(companyId)).map((s) => [s.name, s.rows]));
    assert.equal(sheets["المسؤولون"].length, 1); assert.equal(sheets["اتفاقات الرسوم"][0][5], 75); assert.equal(sheets["المطالبات"][0][5], 120.5);
    const at = { params: Promise.resolve({ companyId }) };
    assert.equal((await archiveFile(request("GET"), at)).status, 200); assert.equal((await archiveFile(request("GET", undefined, { "x-user-superadmin": "false" }), at)).status, 403);

    assert.equal((await companyPartnership(companyId)).problems.length, 1);
    const save = (partners: object[]) => saveContract(request("POST", { contractDate: "2026-12-01", fileUrl: "/c.pdf", partners }), { params: Promise.resolve({ licenseId }) });
    assert.equal((await save(ok.partners)).status, 200); assert.deepEqual((await companyPartnership(companyId)).problems, []);
    const open = async () => (await (await openAccounts(request("POST"), at)).json()).data.created as number;
    const both = await Promise.all([open(), open()]); assert.equal(both[0] + both[1], 2);
    // A renewed contract keeps the account of a partner who stays, and opens one for the partner who joins.
    assert.equal((await save([{ ...ok.partners[0], nameAr: "أ معدل" }, { nameAr: "ج", civilId: "280010100033", sharePercent: "49", nationality: "GCC" }])).status, 200); assert.equal(await open(), 1);
    const accounts = await prisma.chartOfAccount.findMany({ where: { companyId, code: { startsWith: "3030-" } } }); assert.equal(accounts.length, 3); assert.ok(accounts.every((a) => a.type === "EQUITY" && a.normalBalance === "CREDIT" && !a.isHeader));
    assert.equal((await openAccounts(request("POST", undefined, { "x-user-superadmin": "false" }), at)).status, 403);
    // The company is itself a partner in another one: people are traced through it, and it gets an investment account.
    assert.equal((await save([{ nameAr: "x", sharePercent: "100", partnerCompanyId: companyId }])).status, 400); assert.equal((await save([{ nameAr: "x", sharePercent: "100", partnerCompanyId: "missing" }])).status, 400);
    await prisma.company.create({ data: { id: owned, groupId: group.id, nameAr: "Owned test", type: "GROCERY" } }); const ownedLicense = randomUUID();
    await prisma.license.create({ data: { id: ownedLicense, companyId: owned, licenseNumber: `O-${owned.slice(0, 8)}`, commercialNameAr: "Owned", isMainLicense: true, managerName: "مدير" } });
    assert.equal((await saveContract(request("POST", { contractDate: "2026-12-01", fileUrl: "/c.pdf", partners: [{ nameAr: "typed name", sharePercent: "50", partnerCompanyId: companyId }, { nameAr: "د", civilId: "280010100044", sharePercent: "50", nationality: "KW" }] }), { params: Promise.resolve({ licenseId: ownedLicense }) })).status, 200);
    const ownedNow = await companyPartnership(owned); assert.deepEqual(ownedNow.problems, []); assert.equal(ownedNow.contract!.partners[0].nameAr, "Partners test");
    assert.deepEqual((await companyOwnership(owned)).owners.map((o) => [o.nameAr, o.percent]), [["د", 50], ["أ معدل", 25.5], ["ج", 24.5]]);
    assert.deepEqual((await companyOwnership(companyId)).holdings.map((h) => [h.companyId, h.percent]), [[owned, 50]]);
    assert.equal(await open(), 1); assert.equal(await open(), 0); assert.equal((await prisma.chartOfAccount.findFirstOrThrow({ where: { companyId, code: "1300-01" } })).type, "ASSET");
    console.log("partners and archive: all checks passed");
  } finally {
    await prisma.investorClaim.deleteMany({ where: { companyId } }); await prisma.investorAccountAgreement.deleteMany({ where: { companyId } }); await prisma.license.deleteMany({ where: { companyId: { in: [companyId, owned] } } });
    await prisma.chartOfAccount.updateMany({ where: { companyId }, data: { parentId: null } }); await prisma.chartOfAccount.deleteMany({ where: { companyId } });
    await prisma.company.deleteMany({ where: { id: { in: [companyId, owned] } } }); await prisma.investor.deleteMany({ where: { id: investorId } }); await prisma.$disconnect();
  }
}
main().catch((error) => { console.error(error); process.exit(1); });
