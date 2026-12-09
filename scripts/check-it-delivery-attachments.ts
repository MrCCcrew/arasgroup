/**
 * Read-only check after the IT Delivery merge: are any files still attached to the archived
 * Al Wadi copies, and does every IT Delivery employee see all of their files? Changes nothing.
 *   npx tsx scripts/check-it-delivery-attachments.ts
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const TARGET = "co-it-delivery";

async function main() {
  const archived = await prisma.employee.findMany({
    where: { isDeleted: true, notes: { contains: "مدموج في موظف اي تي ديليفري" } },
    select: { id: true, nameAr: true, notes: true, civilId: true },
  });
  const archivedIds = archived.map((e) => e.id);
  // Any file pointing at an archived copy, in any field, deleted or not.
  const onArchived = await prisma.attachment.findMany({
    where: { OR: [{ entityId: { in: archivedIds } }, { refId: { in: archivedIds } }] },
    select: { id: true, entityId: true, refId: true, refModule: true, deletedAt: true, companyId: true },
  });
  console.log(`# نسخ الوادي المؤرشفة: ${archived.length}`);
  console.log(`- مرفقات لسه مربوطة بيها (أي حالة): ${onArchived.length}${onArchived.length ? ` (منها ${onArchived.filter((a) => a.deletedAt).length} محذوفة قبل كده)` : ""}`);
  for (const a of onArchived) {
    const e = archived.find((x) => x.id === a.entityId || x.id === a.refId);
    console.log(`  - ${e?.nameAr}: ${a.refModule}${a.deletedAt ? " (محذوف)" : ""}`);
  }

  const employees = await prisma.employee.findMany({ where: { companyId: TARGET, isDeleted: false }, select: { id: true, nameAr: true, civilId: true } });
  const ids = employees.map((e) => e.id);
  const files = await prisma.attachment.findMany({
    where: { deletedAt: null, OR: [{ entityId: { in: ids } }, { refId: { in: ids } }] },
    select: { entityId: true, refId: true, entityType: true, companyId: true },
  });
  const hidden = files.filter((a) => a.companyId !== TARGET || a.entityType !== "EMPLOYEE");
  const per = new Map<string, number>();
  for (const a of files) { const id = ids.includes(a.entityId ?? "") ? a.entityId! : a.refId; per.set(id, (per.get(id) ?? 0) + 1); }
  console.log(`\n# موظفين اي تي ديليفري: ${employees.length}، إجمالي مرفقاتهم ${files.length}`);
  console.log(`- مرفقات مش هتظهر في ملف الموظف (شركة أو نوع مختلف): ${hidden.length}`);
  const none = employees.filter((e) => !per.get(e.id));
  console.log(`- موظفين ملهمش ولا مرفق: ${none.length}${none.length ? ` — ${none.map((e) => e.nameAr).join("، ")}` : ""}`);

  // Files uploaded to Al Wadi for these people by civil id in another record (not archived copies).
  const civils = employees.map((e) => e.civilId).filter((c): c is string => !!c);
  const others = await prisma.employee.findMany({ where: { civilId: { in: civils }, companyId: { not: TARGET } }, select: { id: true, nameAr: true, companyId: true, isDeleted: true } });
  const otherFiles = others.length ? await prisma.attachment.count({ where: { deletedAt: null, OR: [{ entityId: { in: others.map((o) => o.id) } }, { refId: { in: others.map((o) => o.id) } }] } }) : 0;
  console.log(`\n# نفس الأرقام المدنية في شركات تانية: ${others.length} سجل، عليهم ${otherFiles} مرفق`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
