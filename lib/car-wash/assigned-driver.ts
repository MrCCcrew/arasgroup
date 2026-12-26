import type { Prisma } from "@prisma/client";

/**
 * The wash-staff record of a driver chosen for a vehicle. The drivers list comes from the employee
 * type, and an employee who was not added from the wash company's own form (moved from another
 * company, or imported) has no wash-staff record yet, so it is created here.
 */
export async function resolveCarWashDriver(tx: Prisma.TransactionClient, companyId: string, employeeId: string) {
  const worker = await tx.carWashWorker.findFirst({
    where: { employeeId, companyId, role: { in: ["DRIVER", "CAR_WASH_DRIVER"] } },
    select: { id: true },
  });
  if (worker) return worker;

  const employee = await tx.employee.findFirst({
    where: { id: employeeId, companyId, type: "CAR_WASH_DRIVER", isActive: true, isDeleted: false, carWashWorker: null },
    select: { branchId: true },
  });
  if (!employee) throw new Error("السائق المختار غير موجود ضمن سائقي شركة الغسيل");

  return tx.carWashWorker.create({
    data: { employeeId, companyId, branchId: employee.branchId, role: "CAR_WASH_DRIVER" },
    select: { id: true },
  });
}
