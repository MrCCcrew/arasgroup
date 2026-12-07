import { redirect } from "next/navigation";
import { Header } from "@/components/layout/header";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { ActivityMonitorClient } from "@/components/activity/activity-monitor-client";
import { hasPermission } from "@/lib/auth/permissions";
import { accountKind } from "@/lib/users/account-kind";

export default async function ActivityMonitorPage() {
  const session = await getSession();
  if (!session) redirect("/login");

  const canViewAll = hasPermission(session, "AUDIT_LOGS", "VIEW");

  if (!canViewAll) {
    return (
      <div>
        <Header title="مراقبة النشاط" />
        <div className="page-container">
          <div className="section-card text-center text-muted-foreground">
            <p>غير مصرح لك بعرض سجلات النشاط</p>
          </div>
        </div>
      </div>
    );
  }

  // موظفين إدارة المجموعة النشطين فقط: الحساب مفعّل وعنده سجل نشاط فعلاً
  const rawUsers = await prisma.user.findMany({
    where: { isActive: true, activityLogs: { some: {} } },
    select: {
      id: true,
      nameAr: true,
      nameEn: true,
      email: true,
      accountType: true,
      isSuperAdmin: true,
      hasGlobalGroupAccess: true,
      groupAccess: { select: { id: true } },
      companyAccess: { select: { companyId: true, company: { select: { nameAr: true } } } },
      roles: { select: { companyId: true, role: { select: { name: true } }, company: { select: { nameAr: true } } } },
    },
    orderBy: { nameAr: "asc" },
  });
  const users = rawUsers
    .map(({ accountType, roles, isSuperAdmin, hasGlobalGroupAccess, groupAccess, companyAccess, ...u }) => ({
      ...u,
      kind: accountKind({ accountType, roles, isSuperAdmin, hasGlobalGroupAccess, groupAccess, companyAccess }),
      companyName: roles.find((r) => r.company)?.company?.nameAr ?? companyAccess[0]?.company.nameAr ?? null,
    }))
    .filter((u) => u.kind === "MANAGEMENT");

  return (
    <div>
      <Header
        title="مراقبة النشاط"
        subtitle="عرض وتحليل نشاط الموظفين على أجهزة الكمبيوتر"
      />
      <div className="page-container">
        <ActivityMonitorClient users={users} />
      </div>
    </div>
  );
}
