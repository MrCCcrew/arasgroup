import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { prisma } from "../lib/db";
import { POST } from "../app/api/car-wash/vehicles/route";
import { PATCH } from "../app/api/car-wash/vehicles/[vehicleId]/route";

/** A wash driver without a wash-staff record can still be given a vehicle; nobody else can. */
async function main() {
  const [{ db }] = await prisma.$queryRaw<Array<{ db: string }>>`SELECT DATABASE() AS db`;
  assert.equal(db, "rashidgroup_test");
  const group = await prisma.group.findFirstOrThrow(); const user = await prisma.user.findFirstOrThrow({ select: { id: true } });
  const companyId = randomUUID(); const otherId = randomUUID();
  const headers = { "content-type": "application/json", "x-user-id": user.id, "x-user-email": "wash-test@example.invalid", "x-user-superadmin": "true" };
  const add = (code: string, assignedDriverEmployeeId?: string) => POST(new NextRequest("http://localhost/api/test", { method: "POST", headers, body: JSON.stringify({ companyId, code, nameAr: `سيارة ${code}`, plateNumber: `19/${code}`, assignedDriverEmployeeId }) }));
  const assign = (vehicleId: string, assignedDriverEmployeeId: string) => PATCH(new NextRequest("http://localhost/api/test", { method: "PATCH", headers, body: JSON.stringify({ assignedDriverEmployeeId }) }), { params: Promise.resolve({ vehicleId }) });
  const status = async (response: Response, expected: number) => { const body = await response.json(); assert.equal(response.status, expected, JSON.stringify(body)); return body.data; };
  const person = (type: "CAR_WASH_DRIVER" | "CAR_WASH_WORKER", company = companyId, isActive = true) => prisma.employee.create({ data: { companyId: company, nameAr: "موظف", type, isActive } });
  const worker = (employeeId: string) => prisma.carWashWorker.findUnique({ where: { employeeId } });
  try {
    await prisma.company.createMany({ data: [companyId, otherId].map((id) => ({ id, groupId: group.id, nameAr: "Wash test", type: "CAR_WASH" as const })) });
    const [driver, second, washer, outsider, left] = [await person("CAR_WASH_DRIVER"), await person("CAR_WASH_DRIVER"), await person("CAR_WASH_WORKER"), await person("CAR_WASH_DRIVER", otherId), await person("CAR_WASH_DRIVER", companyId, false)];

    const first = await status(await add("1", driver.id), 201);
    const created = await worker(driver.id); assert.equal(created?.assignedCarWashVehicleId, first.id); assert.equal(created?.role, "CAR_WASH_DRIVER"); assert.equal(created?.companyId, companyId);

    // The same driver moves to another vehicle without a second record; editing works the same way.
    const next = await status(await add("2", driver.id), 201); assert.equal((await worker(driver.id))?.assignedCarWashVehicleId, next.id);
    await status(await assign(first.id, second.id), 200); assert.equal((await worker(second.id))?.assignedCarWashVehicleId, first.id);

    // A washer, another company's driver and one who left are refused, and no vehicle is left behind.
    for (const refused of [washer, outsider, left]) { await status(await add("3", refused.id), 400); assert.equal(await worker(refused.id), null); }
    assert.equal(await prisma.vehicle.count({ where: { companyId } }), 2);
    await status(await add("4"), 201);
    console.log("car wash assigned driver: all checks passed");
  } finally {
    const where = { companyId: { in: [companyId, otherId] } };
    await prisma.auditLog.deleteMany({ where }); await prisma.carWashWorker.deleteMany({ where }); await prisma.carWashVehicle.deleteMany({ where }); await prisma.vehicle.deleteMany({ where }); await prisma.employee.deleteMany({ where });
    await prisma.company.deleteMany({ where: { id: { in: [companyId, otherId] } } }); await prisma.$disconnect();
  }
}
main().catch((error) => { console.error(error); process.exit(1); });
