/**
 * Removes the test data made while checking branch operations on the LOCAL copy only:
 * the test salon employee account, its sales, and the office test sales (TEST-BR-*),
 * together with their journal entries.   npx tsx scripts/cleanup-local-test-data.ts
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const TEST_EMAILS = ["test.salon.branch@example.test"];

async function main() {
  const db = (process.env.DATABASE_URL ?? "").split("/").pop()?.split("?")[0] ?? "";
  if (!db.includes("prodcopy")) throw new Error(`Safety stop: database "${db}" is not the local production copy`);
  const users = await prisma.user.findMany({ where: { email: { in: TEST_EMAILS } }, select: { id: true, email: true } });
  const userIds = users.map((u) => u.id);
  const sales = await prisma.grocerySaleInvoice.findMany({
    where: { OR: [{ createdById: { in: userIds } }, { invoiceNumber: { startsWith: "TEST-BR-" } }, { invoiceNumber: { startsWith: "TEST-NOBR" } }, { invoiceNumber: { startsWith: "TEST-SALE-" } }] },
    select: { id: true, invoiceNumber: true, amount: true },
  });
  const ids = sales.map((s) => s.id);
  const je = await prisma.journalEntry.deleteMany({ where: { refModule: "grocery", refId: { in: ids } } });
  const s = await prisma.grocerySaleInvoice.deleteMany({ where: { id: { in: ids } } });
  await prisma.auditLog.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  let removedUsers = 0;
  for (const u of users) {
    try { await prisma.user.delete({ where: { id: u.id } }); removedUsers++; }
    catch { await prisma.user.update({ where: { id: u.id }, data: { isActive: false } }); console.log(`user ${u.email} kept but disabled (linked records)`); }
  }
  console.log(`removed: ${s.count} test sales, ${je.count} journal entries, ${removedUsers} test account(s)`);
  console.log("CLEANUP_DONE");
}
main().catch((e) => { console.error("FAILED:", e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
