import Image from "next/image";
import { companyTypeLabel } from "@/components/modern/company-meta";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AlertTriangle, Building2, Search, TrendingUp, Truck, UserRound, Users } from "lucide-react";
import { Header } from "@/components/layout/header";
import { getSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { prisma } from "@/lib/db";
import { ExpiryAlertsPanel, getExpiryAlerts } from "./ExpiryAlertsPanel";
import { ModernGroupDashboard } from "./modern/ModernGroupDashboard";
import { getUiStyle } from "@/lib/ui-style";

const DRIVER_TYPES = ["DRIVER", "DELIVERY_DRIVER", "CAR_WASH_DRIVER"] as const;
const ADMIN_TYPES = ["DELIVERY_ADMIN", "OFFICE_EMPLOYEE", "ACCOUNTANT", "MANDOUB", "OFFICE_BOY", "OTHER"] as const;

export default async function GroupDashboardPage({ searchParams }: { searchParams: Promise<{ groupId?: string }> }) {
  const session = await getSession();
  if (!session) redirect("/login");

  const { groupId: requestedGroupId } = await searchParams;
  const accessibleGroups = await prisma.group.findMany({
    where: session.isSuperAdmin || session.hasGlobalGroupAccess
      ? {}
      : { companies: { some: { id: { in: session.companyAccess } } } },
    select: { id: true, nameAr: true },
    orderBy: { createdAt: "asc" },
  });
  const canViewAllGroups = session.isSuperAdmin || session.hasGlobalGroupAccess;
  const currentGroupId = requestedGroupId && accessibleGroups.some((group) => group.id === requestedGroupId)
    ? requestedGroupId
    : canViewAllGroups ? undefined : accessibleGroups[0]?.id;
  if (!currentGroupId && !canViewAllGroups) redirect("/dashboard/settings");

  const groupCompanyIds = (await prisma.company.findMany({ where: currentGroupId ? { groupId: currentGroupId } : { groupId: { in: accessibleGroups.map((group) => group.id) } }, select: { id: true } })).map((company) => company.id);
  const scopedCompanyIds = canViewAllGroups
    ? groupCompanyIds
    : groupCompanyIds.filter((companyId) => session.companyAccess.includes(companyId));
  const companyFilter = { id: { in: scopedCompanyIds } };
  const employeeCompanyFilter = { companyId: { in: scopedCompanyIds } };

  const [companies, totalEmployees, expiringResidencies, totalActiveByCompany, driverByCompany, adminByCompany, investorByCompany, deletedByCompany] =
    await Promise.all([
      prisma.company.findMany({
        where: { isActive: true, ...companyFilter },
        include: { _count: { select: { branches: true } } },
        orderBy: { sortOrder: "asc" },
      }),
      prisma.employee.count({
        where: {
          isActive: true,
          isDeleted: false,
          ...employeeCompanyFilter,
        },
      }),
      prisma.employee.count({
        where: {
          isActive: true,
          isDeleted: false,
          ...employeeCompanyFilter,
          residencyExpiry: { lte: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000), gte: new Date() },
        },
      }),
      prisma.employee.groupBy({
        by: ["companyId"],
        where: {
          isActive: true,
          isDeleted: false,
          ...employeeCompanyFilter,
        },
        _count: { _all: true },
      }),
      prisma.employee.groupBy({
        by: ["companyId"],
        where: {
          isActive: true,
          isDeleted: false,
          type: { in: [...DRIVER_TYPES] },
          ...employeeCompanyFilter,
        },
        _count: { _all: true },
      }),
      prisma.employee.groupBy({
        by: ["companyId"],
        where: {
          isActive: true,
          isDeleted: false,
          investorId: null,
          type: { in: [...ADMIN_TYPES] },
          ...employeeCompanyFilter,
        },
        _count: { _all: true },
      }),
      prisma.employee.groupBy({
        by: ["companyId"],
        where: {
          isActive: true,
          isDeleted: false,
          investorId: { not: null },
          ...employeeCompanyFilter,
        },
        _count: { _all: true },
      }),
      prisma.employee.groupBy({
        by: ["companyId"],
        where: {
          isDeleted: true,
          ...employeeCompanyFilter,
        },
        _count: { _all: true },
      }),
    ]);

  const totalMap = new Map(totalActiveByCompany.map((row) => [row.companyId, row._count._all]));
  const driverMap = new Map(driverByCompany.map((row) => [row.companyId, row._count._all]));
  const adminMap = new Map(adminByCompany.map((row) => [row.companyId, row._count._all]));
  const investorMap = new Map(investorByCompany.map((row) => [row.companyId, row._count._all]));
  const deletedMap = new Map(deletedByCompany.map((row) => [row.companyId, row._count._all]));

  const companyIds = companies.map((company) => company.id);

  const companyTypeLabels: Record<string, string> = {
    DELIVERY: "شركة توصيل",
    CAR_WASH: "شركة غسيل سيارات",
    GENERAL_TRADING: "تجارة عامة",
    CONTRACTING: "مقاولات",
    TRADING: "تجارة عامة",
    HOLDING: "قابضة",
    OTHER: "أخرى",
  };

  const companyTypeColors: Record<string, string> = {
    DELIVERY: "bg-blue-500",
    CAR_WASH: "bg-cyan-500",
    GENERAL_TRADING: "bg-emerald-500",
    CONTRACTING: "bg-orange-500",
    TRADING: "bg-emerald-600",
    HOLDING: "bg-violet-500",
    OTHER: "bg-slate-500",
  };

  const quickLinks = [
    { href: "/dashboard/search", label: "البحث العام", icon: <Search size={16} /> },
    session.isSuperAdmin || hasPermission(session, "USERS", "VIEW")
      ? { href: "/dashboard/users", label: "إدارة المستخدمين", icon: <Users size={16} /> }
      : null,
    true
      ? { href: "/dashboard/settings", label: "إعدادات النظام", icon: <Building2 size={16} /> }
      : null,
  ].filter(Boolean) as { href: string; label: string; icon: React.ReactNode }[];

  // Modern interface: same data, different layout. The classic JSX below is unchanged.
  if ((await getUiStyle()) === "modern") {
    const alertsData = await getExpiryAlerts(companyIds);
    return (
      <ModernGroupDashboard
        userName={session.nameAr}
        companies={companies.map((company) => ({
          id: company.id,
          nameAr: company.nameAr,
          type: company.type,
          logoUrl: company.logoUrl ?? null,
          isActive: company.isActive,
          branches: company._count.branches,
          total: totalMap.get(company.id) ?? 0,
          drivers: driverMap.get(company.id) ?? 0,
          admins: adminMap.get(company.id) ?? 0,
          investorEmployees: investorMap.get(company.id) ?? 0,
          deleted: deletedMap.get(company.id) ?? 0,
        }))}
        totalEmployees={totalEmployees}
        expiringResidencies={expiringResidencies}
        alerts={alertsData}
        showDeleted={session.isSuperAdmin}
        quickLinks={quickLinks.map(({ href, label }) => ({ href, label }))}
      />
    );
  }

  return (
    <div>
      <Header title="لوحة تحكم المجموعة" subtitle="عبد الفتاح راشد سليمان - الكويت" />

      {/* Quick Access - Companies */}
      <section className="border-b bg-gradient-to-b from-background via-background to-muted/30">
        <div className="page-container py-4">
          <div className="rounded-2xl border bg-card/95 p-3 shadow-sm">
            <div className="mb-3 flex items-center justify-between gap-3 px-1">
              <div className="flex items-center gap-2">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary"><Building2 size={18} /></span>
                <div>
                  <h2 className="text-sm font-bold">{"\u0627\u0644\u0648\u0635\u0648\u0644 \u0627\u0644\u0633\u0631\u064a\u0639 \u0644\u0644\u0634\u0631\u0643\u0627\u062a"}</h2>
                  <p className="text-xs text-muted-foreground">{"\u0627\u062e\u062a\u0631 \u0627\u0644\u0634\u0631\u0643\u0629 \u0644\u0644\u062f\u062e\u0648\u0644 \u0625\u0644\u0649 \u0644\u0648\u062d\u0629 \u0627\u0644\u062a\u062d\u0643\u0645 \u0627\u0644\u062e\u0627\u0635\u0629 \u0628\u0647\u0627"}</p>
                </div>
              </div>
              <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">{companies.length} {"\u0634\u0631\u0643\u0629"}</span>
            </div>

            <div className="max-h-[21rem] overflow-y-auto overscroll-contain pr-1">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {companies.map((company) => {
                  const employeeCount = totalMap.get(company.id) ?? 0;
                  return (
                    <Link
                      key={company.id}
                      href={`/dashboard/companies/${company.id}`}
                      className="group relative flex min-w-0 items-center gap-3 overflow-hidden rounded-xl border bg-background px-3 py-3 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/50 hover:bg-primary/[0.03] hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      <span className={`absolute inset-y-0 right-0 w-1 ${companyTypeColors[company.type] ?? "bg-slate-500"}`} />
                      <div className={`flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl ${companyTypeColors[company.type] ?? "bg-slate-500"}`}>
                        {company.logoUrl ? (
                          <Image src={company.logoUrl} alt={company.nameAr} width={40} height={40} className="h-full w-full object-contain p-1" unoptimized />
                        ) : (
                          <span className="text-sm font-bold text-white">{company.nameAr.charAt(0)}</span>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-foreground group-hover:text-primary">{company.nameAr}</p>
                        <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
                          <span className="truncate">{companyTypeLabels[company.type] ?? companyTypeLabel(company.type)}</span>
                          <span className="h-1 w-1 shrink-0 rounded-full bg-border" />
                          <span className="inline-flex shrink-0 items-center gap-1"><Users size={11} /> {employeeCount}</span>
                          {company._count.branches > 0 && <span className="shrink-0">{company._count.branches} {"\u0641\u0631\u0639"}</span>}
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>
      <div className="page-container">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <StatCard icon={<Building2 size={20} className="text-blue-600" />} label="إجمالي الشركات" value={companies.length} bg="bg-blue-50" />
          <StatCard icon={<Users size={20} className="text-green-600" />} label="إجمالي الموظفين" value={totalEmployees} bg="bg-green-50" />
          <StatCard icon={<AlertTriangle size={20} className="text-yellow-600" />} label="إقامات تنتهي قريبًا" value={expiringResidencies} bg="bg-yellow-50" alert />
          <StatCard icon={<TrendingUp size={20} className="text-purple-600" />} label="الفترة المالية" value={new Date().getFullYear()} bg="bg-purple-50" />
        </div>

        <ExpiryAlertsPanel companyIds={companyIds} />

        <div className="rounded-2xl border bg-card p-5">
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div>
              <h2 className="text-lg font-bold">البحث العام</h2>
              <p className="text-sm text-muted-foreground">ابحث عن ترخيص أو مسئول أو موظف عبر كل الشركات المسموح لك بها.</p>
            </div>
            <form action="/dashboard/search" className="flex w-full flex-col gap-2 md:w-auto md:min-w-[32rem] md:flex-row">
              <input
                type="text"
                name="q"
                placeholder="اكتب الاسم أو الرقم أو الجوال"
                className="input-field w-full md:min-w-[22rem]"
              />
              <button type="submit" className="inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground">
                <Search size={15} />
                بحث
              </button>
            </form>
          </div>
        </div>

        <div>
          <h2 className="mb-4 text-lg font-bold">الشركات</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {companies.map((company) => {
              const total = totalMap.get(company.id) ?? 0;
              const drivers = driverMap.get(company.id) ?? 0;
              const admins = adminMap.get(company.id) ?? 0;
              const investorEmployees = investorMap.get(company.id) ?? 0;
              const deleted = deletedMap.get(company.id) ?? 0;

              return (
                <Link key={company.id} href={`/dashboard/companies/${company.id}`} className="block group">
                  <div className="rounded-xl border bg-card p-5 transition-all group-hover:border-primary/30 group-hover:shadow-md">
                    <div className="flex items-start gap-4">
                      <div className={`flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg ${companyTypeColors[company.type] ?? "bg-gray-500"}`}>
                        {company.logoUrl ? (
                          <Image src={company.logoUrl} alt={company.nameAr} width={40} height={40} className="h-full w-full object-contain p-0.5" unoptimized />
                        ) : (
                          <span className="text-sm font-bold text-white">{company.nameAr.charAt(0)}</span>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate font-bold text-foreground">{company.nameAr}</h3>
                        <p className="mt-0.5 text-xs text-muted-foreground">{companyTypeLabels[company.type] ?? companyTypeLabel(company.type)}</p>
                      </div>
                    </div>

                    <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-4">
                      <div className="text-center">
                        <p className="text-lg font-bold text-foreground">{total}</p>
                        <p className="text-xs text-muted-foreground">موظف نشط</p>
                      </div>
                      <div className="text-center">
                        <p className="text-lg font-bold text-foreground">{company._count.branches}</p>
                        <p className="text-xs text-muted-foreground">فرع</p>
                      </div>
                    </div>

                    <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-lg bg-sky-50 px-3 py-2 text-sky-700">
                        <div className="flex items-center justify-between gap-2">
                          <span>السائقون</span>
                          <Truck size={13} />
                        </div>
                        <div className="mt-1 font-bold">{drivers}</div>
                      </div>
                      <div className="rounded-lg bg-blue-50 px-3 py-2 text-blue-700">
                        <div className="flex items-center justify-between gap-2">
                          <span>الإداريون</span>
                          <Users size={13} />
                        </div>
                        <div className="mt-1 font-bold">{admins}</div>
                      </div>
                      <div className="rounded-lg bg-amber-50 px-3 py-2 text-amber-700">
                        <div className="flex items-center justify-between gap-2">
                          <span>موظفو المسئولين</span>
                          <UserRound size={13} />
                        </div>
                        <div className="mt-1 font-bold">{investorEmployees}</div>
                      </div>
                      {session.isSuperAdmin && (
                        <div className="rounded-lg bg-red-50 px-3 py-2 text-red-700">
                          <div className="flex items-center justify-between gap-2">
                            <span>المحذوفون</span>
                            <AlertTriangle size={13} />
                          </div>
                          <div className="mt-1 font-bold">{deleted}</div>
                        </div>
                      )}
                    </div>

                    <div className="mt-3 flex items-center justify-between">
                      <span className={`rounded-full px-2 py-1 text-xs ${company.isActive ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"}`}>
                        {company.isActive ? "نشط" : "متوقف"}
                      </span>
                      <span className="text-xs font-medium text-primary group-hover:underline">دخول →</span>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>

        {quickLinks.length > 0 ? (
          <div>
            <h2 className="mb-4 text-lg font-bold">روابط سريعة</h2>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {quickLinks.map((link) => (
                <Link key={link.href} href={link.href} className="flex items-center gap-2 rounded-lg bg-muted/50 p-3 text-sm font-medium transition-colors hover:bg-muted">
                  {link.icon}
                  {link.label}
                </Link>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  bg,
  alert,
}: {
  icon: React.ReactNode;
  label: string;
  value: number | string;
  bg: string;
  alert?: boolean;
}) {
  return (
    <div className={`stat-card ${alert ? "border-yellow-200" : ""}`}>
      <div className={`flex h-10 w-10 items-center justify-center rounded-lg ${bg}`}>{icon}</div>
      <div>
        <p className="text-2xl font-bold">{value}</p>
        <p className="text-xs text-muted-foreground">{label}</p>
      </div>
    </div>
  );
}

