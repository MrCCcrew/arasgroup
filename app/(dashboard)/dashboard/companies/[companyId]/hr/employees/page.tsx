import { employeeCompanyScope, employeeListParams, employeeListWhere, type EmployeeListFilters } from "@/lib/hr/employee-list";
import { canAccessCompany, getAccessibleBranchIds, hasPermission } from "@/lib/auth/permissions";
import Link from "next/link";
import { AlertTriangle, Plus, Printer, Search, X } from "lucide-react";
import { redirect } from "next/navigation";
import { Header } from "@/components/layout/header";
import { PermitBadge } from "@/components/hr/permit-badge";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { getLocale } from "@/lib/i18n";
import { daysUntilExpiry, formatDate, formatDateShort, formatKWD } from "@/lib/utils";
import { DeleteButton } from "@/components/ui/delete-button";
import { RestoreEmployeeButton } from "@/components/hr/restore-employee-button";
import { PermanentDeleteEmployeeButton } from "@/components/hr/permanent-delete-employee-button";
import { EmployeeQuickSearch } from "@/components/hr/employee-quick-search";

interface Props {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<EmployeeListFilters>;
}

const typeLabels = {
  ar: {
    DRIVER: "سائق",
    DELIVERY_DRIVER: "سائق توصيل",
    DELIVERY_ADMIN: "إداري توصيل",
    CAR_WASH_DRIVER: "سائق غسيل",
    CAR_WASH_WORKER: "عامل غسيل",
    OFFICE_EMPLOYEE: "موظف مكتب",
    ACCOUNTANT: "محاسب",
    MANDOUB: "مندوب",
    OFFICE_BOY: "فراش",
    OTHER: "أخرى",
  },
  en: {
    DRIVER: "Driver",
    DELIVERY_DRIVER: "Delivery Driver",
    DELIVERY_ADMIN: "Delivery Admin",
    CAR_WASH_DRIVER: "Car Wash Driver",
    CAR_WASH_WORKER: "Car Wash Worker",
    OFFICE_EMPLOYEE: "Office Employee",
    ACCOUNTANT: "Accountant",
    MANDOUB: "Mandoub",
    OFFICE_BOY: "Office Boy",
    OTHER: "Other",
  },
} as const;

const DRIVER_TYPES = ["DRIVER", "DELIVERY_DRIVER", "CAR_WASH_DRIVER"] as const;
const ADMIN_TYPES = ["DELIVERY_ADMIN", "OFFICE_EMPLOYEE", "ACCOUNTANT", "MANDOUB", "OFFICE_BOY", "OTHER"] as const;

type EmployeeType = keyof typeof typeLabels.ar;

type LicenseName = { commercialNameAr: string; commercialNameEn: string | null };

/** The licenses on a file, one line each: a license used for several things is named once with all its uses. */
function licenseLines(
  employee: {
    residencyLicenseId: string | null; residencyLicense: LicenseName | null;
    workPermitLicenseId: string | null; workPermitLicense: LicenseName | null;
    licenseId: string | null; license: (LicenseName & { isMainLicense: boolean; mainLicenseId: string | null; mainLicense: LicenseName | null }) | null;
  },
  locale: "ar" | "en",
) {
  const en = locale === "en";
  const lines: { id: string; name: string; uses: string[] }[] = [];
  const add = (use: string, id: string | null | undefined, license: LicenseName | null | undefined, always = false) => {
    if (!license && !always) return;
    const key = license && id ? id : "none";
    const line = lines.find((row) => row.id === key);
    if (line) line.uses.push(use);
    else lines.push({ id: key, uses: [use], name: license ? (en ? license.commercialNameEn ?? license.commercialNameAr : license.commercialNameAr) : en ? "Not set" : "غير محدد" });
  };
  const own = employee.license;
  add(en ? "Residency" : "الإقامة", employee.residencyLicenseId, employee.residencyLicense, true);
  add(en ? "Work" : "العمل", employee.workPermitLicenseId, employee.workPermitLicense, true);
  add(en ? "Main" : "الرئيسي", own?.isMainLicense ? employee.licenseId : own?.mainLicenseId, own?.isMainLicense ? own : own?.mainLicense);
  if (own && !own.isMainLicense) add(en ? "Sub" : "الفرعي", employee.licenseId, own);
  return lines;
}

function buildEmployeesHref(
  companyId: string,
  params: EmployeeListFilters = {},
) {
  const searchParams = employeeListParams(params);

  const query = searchParams.toString();
  return `/dashboard/companies/${companyId}/hr/employees${query ? `?${query}` : ""}`;
}

export default async function EmployeesPage({ params, searchParams }: Props) {
  const { companyId } = await params;
  const query = await searchParams;
  const session = await getSession();
  if (!session) redirect("/login");
  if (!canAccessCompany(session, companyId) || !hasPermission(session, "HR", "VIEW", { companyId })) redirect("/dashboard");
  const branchIds = getAccessibleBranchIds(session, companyId);

  const locale = await getLocale();
  const numberLocale = "en-US"; // Always use English numbers for salary
  const dateLocale = locale === "en" ? "en-US" : "ar-KW";
  const getTypeLabel = (type: EmployeeType) => typeLabels[locale][type];
  const showingDeleted = query.status === "deleted";
  const showingInactive = query.status === "inactive";

  const scope = employeeCompanyScope(companyId, branchIds);
  const activeWhere = { AND: [scope, { isActive: true, isDeleted: false }] };
  const inactiveWhere = { AND: [scope, { isActive: false, isDeleted: false }] };
  const deletedWhere = { AND: [scope, { isDeleted: true }] };
  const baseWhere = showingDeleted ? deletedWhere : showingInactive ? inactiveWhere : activeWhere;

  const residences = await prisma.employee.findMany({
    where: { ...baseWhere, residentialAddress: { not: null } },
    select: { residentialAddress: true },
    distinct: ["residentialAddress"],
    orderBy: { residentialAddress: "asc" },
  });
  const residenceOptions = residences.map(row => row.residentialAddress!).filter(value => value.trim());

  // Get only licenses that are actually used by employees (separated by type)
  const [usedResidencyLicenseIds, usedWorkPermitLicenseIds, usedMainLicenseIds, usedSubLicenseIds] = await Promise.all([
    // Residency licenses
    prisma.employee.findMany({
      where: { ...activeWhere, residencyLicenseId: { not: null } },
      select: { residencyLicenseId: true },
      distinct: ['residencyLicenseId'],
    }).then(emps => emps.map(e => e.residencyLicenseId!)),
    // Work permit licenses
    prisma.employee.findMany({
      where: { ...activeWhere, workPermitLicenseId: { not: null } },
      select: { workPermitLicenseId: true },
      distinct: ['workPermitLicenseId'],
    }).then(emps => emps.map(e => e.workPermitLicenseId!)),
    // Main licenses (licenseId where license.isMainLicense = true)
    prisma.employee.findMany({
      where: { ...activeWhere, licenseId: { not: null }, license: { isMainLicense: true } },
      select: { licenseId: true },
      distinct: ['licenseId'],
    }).then(emps => emps.map(e => e.licenseId!)),
    // Sub licenses (licenseId where license.isMainLicense = false)
    prisma.employee.findMany({
      where: { ...activeWhere, licenseId: { not: null }, license: { isMainLicense: false } },
      select: { licenseId: true },
      distinct: ['licenseId'],
    }).then(emps => emps.map(e => e.licenseId!)),
  ]);

  const [investorEmployeeCount, companyEmployeeCount, driverCount, adminCount, inactiveCount, deletedCount, positions, residencyLicenses, workPermitLicenses, mainLicenses, subLicenses, employees] = await Promise.all([
    prisma.employee.count({ where: { ...activeWhere, investorId: { not: null } } }),
    prisma.employee.count({ where: { ...activeWhere, investorId: null } }),
    prisma.employee.count({ where: { ...activeWhere, type: { in: [...DRIVER_TYPES] } } }),
    prisma.employee.count({ where: { ...activeWhere, investorId: null, type: { in: [...ADMIN_TYPES] } } }),
    prisma.employee.count({ where: inactiveWhere }),
    prisma.employee.count({ where: deletedWhere }),
    prisma.employeePosition.findMany({
      where: { companyId, isActive: true },
      select: { id: true, nameAr: true, nameEn: true },
      orderBy: { sortOrder: "asc" },
    }),
    // Residency licenses
    prisma.license.findMany({
      where: { id: { in: usedResidencyLicenseIds } },
      select: { id: true, commercialNameAr: true, commercialNameEn: true, civilEntityNumber: true, mainLicenseId: true },
      orderBy: { commercialNameAr: "asc" },
    }),
    // Work permit licenses
    prisma.license.findMany({
      where: { id: { in: usedWorkPermitLicenseIds } },
      select: { id: true, commercialNameAr: true, commercialNameEn: true, civilEntityNumber: true, mainLicenseId: true },
      orderBy: { commercialNameAr: "asc" },
    }),
    // Main licenses
    prisma.license.findMany({
      where: { isMainLicense: true, id: { in: usedMainLicenseIds } },
      select: { id: true, commercialNameAr: true, commercialNameEn: true, civilEntityNumber: true },
      orderBy: { commercialNameAr: "asc" },
    }),
    // Sub licenses
    prisma.license.findMany({
      where: { isMainLicense: false, id: { in: usedSubLicenseIds } },
      select: { id: true, commercialNameAr: true, commercialNameEn: true, civilEntityNumber: true, mainLicenseId: true },
      orderBy: { commercialNameAr: "asc" },
    }),
    prisma.employee.findMany({
      where: employeeListWhere(companyId, query, branchIds),
      include: {
        branch: { select: { nameAr: true, nameEn: true } },
        temporaryPermits: { where: { endedAt: null, renewed: false }, select: { endDate: true, durationMonths: true, sponsorFileNumber: true, startDate: true }, take: 1 },
        investor: { select: { nameAr: true, nameEn: true } },
        position: { select: { nameAr: true, nameEn: true } },
        license: {
          select: {
            commercialNameAr: true,
            commercialNameEn: true,
            managerName: true,
            isMainLicense: true,
            mainLicenseId: true,
            mainLicense: { select: { commercialNameAr: true, commercialNameEn: true, managerName: true } },
          },
        },
        residencyLicense: { select: { commercialNameAr: true, commercialNameEn: true } },
        workPermitLicense: { select: { commercialNameAr: true, commercialNameEn: true } },
        driver: { select: { id: true, isRegisteredTalabat: true, isRegisteredRoPops: true, walletBalance: true } },
        carWashWorker: { select: { role: true } },
      },
      orderBy: showingDeleted ? [{ deletedAt: "desc" }, { nameAr: "asc" }] : [{ type: "asc" }, { nameAr: "asc" }],
    }),
  ]);

  type EmployeeRow = typeof employees[number];
  const typeCounts = employees.reduce<Record<string, number>>((accumulator: Record<string, number>, employee: EmployeeRow) => {
    accumulator[employee.type] = (accumulator[employee.type] ?? 0) + 1;
    return accumulator;
  }, {});

  const totalCount = investorEmployeeCount + companyEmployeeCount;
  const inactiveSubtitle = `${inactiveCount} ${locale === "en" ? "inactive employee(s)" : "موظف غير نشط"}`;
  const subtitle = showingDeleted
    ? `${deletedCount} ${locale === "en" ? "deleted employee(s)" : "موظف محذوف"}`
    : `${totalCount} ${locale === "en" ? "active employee(s)" : "موظف نشط"}`;

  const printQuery = employeeListParams(query);
  const printHref = `/dashboard/companies/${companyId}/hr/employees/print${printQuery.toString() ? `?${printQuery.toString()}` : ""}`;

  return (
    <div>
      <Header
        title={locale === "en" ? "Employees" : "الموظفون"}
        subtitle={showingInactive ? inactiveSubtitle : subtitle}
        companyId={companyId}
        actions={
          showingDeleted ? null : (
            <div className="flex items-center gap-2">
              <Link
                href={printHref}
                target="_blank"
                className="flex items-center gap-2 rounded-lg border bg-card px-4 py-2 text-sm font-medium hover:bg-muted"
              >
                <Printer size={16} />
                {locale === "en" ? "Print report" : "طباعة التقرير"}
              </Link>
              <Link
                href={`/dashboard/companies/${companyId}/hr/employees/new`}
                className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
              >
                <Plus size={16} />
                {locale === "en" ? "New employee" : "موظف جديد"}
              </Link>
            </div>
          )
        }
      />

      <div className="page-container space-y-4">
        <div className="flex flex-wrap gap-2">
          <Link
            href={buildEmployeesHref(companyId, { residentialAddress: query.residentialAddress })}
            className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${!showingDeleted && !showingInactive && !query.group && !query.category ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
          >
            {locale === "en" ? "All active" : "كل النشطين"} ({totalCount})
          </Link>
          <Link
            href={buildEmployeesHref(companyId, { residentialAddress: query.residentialAddress, category: "drivers" })}
            className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${!showingDeleted && query.category === "drivers" ? "bg-sky-600 text-white" : "border-sky-300 text-sky-700 hover:bg-sky-50"}`}
          >
            {locale === "en" ? "Drivers" : "السائقون"} ({driverCount})
          </Link>
          <Link
            href={buildEmployeesHref(companyId, { residentialAddress: query.residentialAddress, category: "admins" })}
            className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${!showingDeleted && query.category === "admins" ? "bg-blue-600 text-white" : "border-blue-300 text-blue-700 hover:bg-blue-50"}`}
          >
            {locale === "en" ? "Administrative" : "الإداريون"} ({adminCount})
          </Link>
          <Link
            href={buildEmployeesHref(companyId, { residentialAddress: query.residentialAddress, group: "investor" })}
            className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${!showingDeleted && query.group === "investor" ? "bg-amber-600 text-white" : "border-amber-300 text-amber-700 hover:bg-amber-50"}`}
          >
            {locale === "en" ? "Investor employees" : "موظفو المسئولين"} ({investorEmployeeCount})
          </Link>
          <Link
            href={buildEmployeesHref(companyId, { residentialAddress: query.residentialAddress, group: "company" })}
            className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${!showingDeleted && query.group === "company" ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
          >
            {locale === "en" ? "Company employees" : "موظفو الشركة"} ({companyEmployeeCount})
          </Link>
          <Link
            href={buildEmployeesHref(companyId, { residentialAddress: query.residentialAddress, status: "inactive" })}
            className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${showingInactive ? "bg-orange-600 text-white" : "border-orange-300 text-orange-700 hover:bg-orange-50"}`}
          >
            {locale === "en" ? "Inactive" : "غير النشطين"} ({inactiveCount})
          </Link>
          <Link
            href={buildEmployeesHref(companyId, { residentialAddress: query.residentialAddress, status: "deleted" })}
            className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${showingDeleted ? "bg-red-600 text-white" : "border-red-300 text-red-700 hover:bg-red-50"}`}
          >
            {locale === "en" ? "Deleted" : "المحذوفون"} ({deletedCount})
          </Link>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link
            href={buildEmployeesHref(companyId, {
              residentialAddress: query.residentialAddress,
              group: query.group,
              status: query.status,
              category: query.category,
              search: query.search,
            })}
            className={`rounded-full border px-3 py-1.5 text-sm transition-colors ${!query.type ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
          >
            {locale === "en" ? "All types" : "كل الأنواع"}
          </Link>
          {Object.entries(typeLabels[locale]).map(([type, label]: [string, string]) => {
            const count = typeCounts[type] ?? 0;
            if (count === 0) return null;

            return (
              <Link
                key={type}
                href={buildEmployeesHref(companyId, {
              residentialAddress: query.residentialAddress,
                  group: query.group,
                  status: query.status,
                  category: query.category,
                  search: query.search,
                  type,
                })}
                className={`rounded-full border px-3 py-1.5 text-sm transition-colors ${query.type === type ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
              >
                {label} ({count})
              </Link>
            );
          })}
        </div>

        {/* Position filter */}
        {positions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <Link
              href={buildEmployeesHref(companyId, {
              residentialAddress: query.residentialAddress,
                group: query.group,
                status: query.status,
                category: query.category,
                search: query.search,
                type: query.type,
                residencyLicenseId: query.residencyLicenseId,
                workPermitLicenseId: query.workPermitLicenseId,
                mainLicenseId: query.mainLicenseId,
                subLicenseId: query.subLicenseId,
              })}
              className={`rounded-full border px-3 py-1.5 text-sm transition-colors ${!query.positionId ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
            >
              {locale === "en" ? "All positions" : "كل الوظائف"}
            </Link>
            {positions.map((p) => (
              <Link
                key={p.id}
                href={buildEmployeesHref(companyId, {
              residentialAddress: query.residentialAddress,
                  group: query.group,
                  status: query.status,
                  category: query.category,
                  search: query.search,
                  type: query.type,
                  positionId: p.id,
                  residencyLicenseId: query.residencyLicenseId,
                  workPermitLicenseId: query.workPermitLicenseId,
                  mainLicenseId: query.mainLicenseId,
                  subLicenseId: query.subLicenseId,
                })}
                className={`rounded-full border px-3 py-1.5 text-sm transition-colors ${query.positionId === p.id ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
              >
                {locale === "en" ? p.nameEn || p.nameAr : p.nameAr}
              </Link>
            ))}
          </div>
        )}

        <EmployeeQuickSearch
          companyId={companyId}
          printHref={printHref}
          residences={residenceOptions}
          currentFilters={{
            residentialAddress: query.residentialAddress,
            group: query.group,
            status: query.status,
            category: query.category,
            type: query.type,
            positionId: query.positionId,
            residencyLicenseId: query.residencyLicenseId,
            workPermitLicenseId: query.workPermitLicenseId,
            mainLicenseId: query.mainLicenseId,
            subLicenseId: query.subLicenseId,
            search: query.search,
          }}
          initialSearch={query.search || ""}
          locale={locale}
          residencyLicenses={residencyLicenses}
          workPermitLicenses={workPermitLicenses}
          mainLicenses={mainLicenses}
          subLicenses={subLicenses}
        />

        {/* Related details share a column so the whole row fits without sideways scrolling; below 1200px each row becomes a card. */}
        <div className="overflow-hidden rounded-xl border bg-card">
          <table className="ar-table emp-table">
            <thead>
              <tr>
                <th>{locale === "en" ? "Employee" : "الموظف"}</th>
                <th>{locale === "en" ? "Civil ID and residency" : "الرقم المدني والإقامة"}</th>
                <th>{locale === "en" ? "Position and salary" : "الوظيفة والراتب"}</th>
                <th>{locale === "en" ? "Licenses" : "التراخيص"}</th>
                <th>{locale === "en" ? "Phone and residence" : "التليفون والسكن"}</th>
                <th>{showingDeleted ? (locale === "en" ? "Deleted at" : "تاريخ الحذف") : locale === "en" ? "Actions" : "إجراءات"}</th>
              </tr>
            </thead>
            <tbody>
              {employees.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-muted-foreground">
                    {locale === "en" ? "No employees found" : "لا يوجد موظفون"}
                  </td>
                </tr>
              ) : (
                employees.map((employee: EmployeeRow) => {
                  const days = daysUntilExpiry(employee.residencyExpiry);
                  const isExpired = days !== null && days < 0;
                  const isExpiringSoon = days !== null && days <= 60;
                  const notSet = locale === "en" ? "Not set" : "غير محدد";
                  const main = employee.license?.isMainLicense ? employee.license : employee.license?.mainLicense;
                  const signer = main?.managerName;

                  return (
                    <tr
                      key={employee.id}
                      className={`transition-colors hover:bg-muted/20 ${!showingDeleted && isExpiringSoon ? "bg-yellow-50/30" : ""}`}
                    >
                      <td>
                        <Link href={`/dashboard/companies/${companyId}/hr/employees/${employee.id}`} className="font-semibold hover:text-primary hover:underline">{employee.nameAr}</Link>
                        {employee.nameEn ? <p className="break-words text-xs text-muted-foreground" dir="ltr" style={{ textAlign: locale === "en" ? "left" : "right" }}>{employee.nameEn}</p> : null}
                        <p className="mt-0.5 text-xs text-muted-foreground">{locale === "en" ? "No. " : "رقم "}<span className="font-mono">{employee.employeeNumber ?? "—"}</span></p>
                        <PermitBadge permit={employee.temporaryPermits[0]} locale={locale} />
                      </td>

                      <td data-label={locale === "en" ? "Civil ID and residency" : "الرقم المدني والإقامة"}>
                        <p className="tabular-nums"><bdi dir="ltr">{employee.civilId ?? notSet}</bdi></p>
                        <p className={`mt-0.5 text-xs ${isExpired ? "font-semibold text-red-700" : isExpiringSoon ? "font-semibold text-amber-700" : "text-muted-foreground"}`}>
                          {isExpired ? (locale === "en" ? "Expired " : "انتهت ") : locale === "en" ? "Expires " : "تنتهي "}
                          <bdi dir="ltr" className="tabular-nums">{employee.residencyExpiry ? formatDateShort(employee.residencyExpiry, "en-US") : notSet}</bdi>
                        </p>
                      </td>

                      <td data-label={locale === "en" ? "Position and salary" : "الوظيفة والراتب"}>
                        <p>{employee.position ? (locale === "en" ? employee.position.nameEn ?? employee.position.nameAr : employee.position.nameAr) : <span className="text-muted-foreground">{notSet}</span>}</p>
                        <p className="mt-0.5 font-semibold tabular-nums"><bdi dir="ltr">{employee.baseSalary ? formatKWD(Number(employee.baseSalary), numberLocale) : notSet}</bdi></p>
                        {employee.investor ? (
                          <span className="mt-1 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">
                            {locale === "en" ? employee.investor.nameEn ?? employee.investor.nameAr : employee.investor.nameAr}
                          </span>
                        ) : null}
                      </td>

                      <td data-label={locale === "en" ? "Licenses" : "التراخيص"}>
                        {licenseLines(employee, locale).map((line) => (
                          <p key={line.id} className="mb-1 last:mb-0">
                            <span className="text-xs text-muted-foreground">{line.uses.join(locale === "en" ? ", " : " · ")}: </span>
                            {line.name}
                          </p>
                        ))}
                        <p className="mt-1 text-xs text-muted-foreground">{locale === "en" ? "Authorized signer: " : "المفوض بالتوقيع: "}{signer ?? notSet}</p>
                      </td>

                      <td data-label={locale === "en" ? "Phone and residence" : "التليفون والسكن"}>
                        <p className="tabular-nums"><bdi dir="ltr">{employee.phone ?? notSet}</bdi></p>
                        <p className="mt-0.5 break-words text-xs text-muted-foreground">{employee.residentialAddress || "—"}</p>
                      </td>

                      <td>
                        {showingDeleted ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="w-full text-xs">{employee.deletedAt ? formatDateShort(employee.deletedAt, "en-US") : "—"}</span>
                            <RestoreEmployeeButton employeeId={employee.id} label={locale === "en" ? "Restore" : "استعادة"} />
                            <PermanentDeleteEmployeeButton
                              employeeId={employee.id}
                              employeeName={employee.nameAr}
                              label={locale === "en" ? "Delete permanently" : "حذف نهائي"}
                            />
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1">
                            <Link
                              href={`/dashboard/companies/${companyId}/hr/employees/${employee.id}`}
                              className="rounded p-1.5 text-xs text-primary hover:underline"
                            >
                              {locale === "en" ? "View" : "عرض"}
                            </Link>
                            <Link
                              href={`/dashboard/companies/${companyId}/hr/employees/${employee.id}/edit`}
                              className="rounded p-1.5 text-xs text-muted-foreground hover:text-foreground hover:underline"
                            >
                              {locale === "en" ? "Edit" : "تعديل"}
                            </Link>
                            <DeleteButton apiUrl={`/api/hr/employees/${employee.id}`} label={locale === "en" ? "Delete" : "حذف"} />
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
