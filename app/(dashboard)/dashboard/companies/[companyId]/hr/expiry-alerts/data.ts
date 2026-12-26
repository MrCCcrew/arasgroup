import { prisma } from "@/lib/db";
import { getAccessibleBranchIds, hasPermission } from "@/lib/auth/permissions";
import type { SessionUser } from "@/lib/types";
import { permitsToRenew } from "@/lib/hr/temporary-permits";
import type { AlertCategory, ExpiryAlertItem } from "./shared";

export type AlertLocale = "ar" | "en";

const EMPLOYEE_VEHICLE_WINDOW_DAYS = 60;
const LICENSE_WINDOW_DAYS = 90;

// مسميات أنواع الموظفين (عربي/إنجليزي) — تستخدم في عمود التفصيل بدل عرض الـ enum الخام
const EMPLOYEE_TYPE_LABELS: Record<string, { ar: string; en: string }> = {
  DRIVER: { ar: "سائق", en: "Driver" },
  DELIVERY_DRIVER: { ar: "سائق توصيل", en: "Delivery Driver" },
  DELIVERY_ADMIN: { ar: "إداري توصيل", en: "Delivery Admin" },
  CAR_WASH_DRIVER: { ar: "سائق غسيل", en: "Car Wash Driver" },
  CAR_WASH_WORKER: { ar: "عامل غسيل", en: "Car Wash Worker" },
  OFFICE_EMPLOYEE: { ar: "موظف مكتب", en: "Office Employee" },
  ACCOUNTANT: { ar: "محاسب", en: "Accountant" },
  MANDOUB: { ar: "مندوب", en: "Mandoub" },
  OFFICE_BOY: { ar: "عامل خدمات", en: "Office Boy" },
  OTHER: { ar: "أخرى", en: "Other" },
};

type EmployeeAlertRow = {
  id: string;
  employeeNumber: string | null;
  nameAr: string;
  civilId: string | null;
  type: string;
  baseSalary: any;
  phone: string | null;
  residencyExpiry: Date | null;
  licenseExpiry: Date | null;
  healthCardExpiryDate: Date | null;
  passportExpiryDate: Date | null;
  municipalityCardExpiryDate: Date | null;
  visaExpiryDate: Date | null;
  position: { nameAr: string; nameEn: string | null } | null;
  investor: { nameAr: string; nameEn: string | null } | null;
  license: { commercialNameAr: string; managerName: string | null } | null;
  residencyLicense: { commercialNameAr: string } | null;
  workPermitLicense: { commercialNameAr: string } | null;
};

type VehicleAlertRow = {
  id: string;
  plateNumber: string;
  vehicleNumber: string | null;
  make: string | null;
  model: string | null;
  insuranceExpiry: Date | null;
  insuranceExpiryDate: Date | null;
  registrationExpiry: Date | null;
  municipalityCardExpiryDate: Date | null;
  advertisingCardExpiryDate: Date | null;
  foodLicenseExpiryDate: Date | null;
};

type LicenseAlertRow = {
  id: string;
  commercialNameAr: string;
  licenseNumber: string;
  licenseExpiryDate: Date | null;
  fireLicenseExpiryDate: Date | null;
  healthLicenseExpiryDate: Date | null;
  chamberOfCommerceExpiryDate: Date | null;
  advertisingLicenseExpiryDate: Date | null;
  trafficCertExpiryDate: Date | null;
  customsCertExpiryDate: Date | null;
  importLicenseExpiryDate: Date | null;
};

type TypeDef<R> = { key: keyof R; ar: string; en: string };

const EMPLOYEE_TYPES: Array<TypeDef<EmployeeAlertRow>> = [
  { key: "residencyExpiry", ar: "انتهاء الإقامة", en: "Residency expiry" },
  { key: "licenseExpiry", ar: "انتهاء رخصة القيادة", en: "Driving license expiry" },
  { key: "healthCardExpiryDate", ar: "انتهاء كارت الصحة", en: "Health card expiry" },
  { key: "passportExpiryDate", ar: "انتهاء جواز السفر", en: "Passport expiry" },
  { key: "municipalityCardExpiryDate", ar: "انتهاء بطاقة البلدية", en: "Municipality card expiry" },
  { key: "visaExpiryDate", ar: "انتهاء الفيزا", en: "Visa expiry" },
];

const VEHICLE_TYPES: Array<TypeDef<VehicleAlertRow>> = [
  { key: "insuranceExpiry", ar: "انتهاء التأمين", en: "Insurance expiry" },
  { key: "insuranceExpiryDate", ar: "انتهاء التأمين", en: "Insurance expiry" },
  { key: "registrationExpiry", ar: "انتهاء التسجيل", en: "Registration expiry" },
  { key: "municipalityCardExpiryDate", ar: "انتهاء بطاقة البلدية", en: "Municipality card expiry" },
  { key: "advertisingCardExpiryDate", ar: "انتهاء بطاقة الإعلان", en: "Advertising card expiry" },
  { key: "foodLicenseExpiryDate", ar: "انتهاء الترخيص الصحي للمركبة", en: "Vehicle food license expiry" },
];

const LICENSE_TYPES: Array<TypeDef<LicenseAlertRow>> = [
  { key: "licenseExpiryDate", ar: "انتهاء الرخصة التجارية", en: "Commercial license expiry" },
  { key: "fireLicenseExpiryDate", ar: "انتهاء رخصة الإطفاء", en: "Fire license expiry" },
  { key: "healthLicenseExpiryDate", ar: "انتهاء الرخصة الصحية", en: "Health license expiry" },
  { key: "chamberOfCommerceExpiryDate", ar: "انتهاء شهادة غرفة التجارة", en: "Chamber of Commerce certificate expiry" },
  { key: "advertisingLicenseExpiryDate", ar: "انتهاء رخصة الإعلانات", en: "Advertising license expiry" },
  { key: "trafficCertExpiryDate", ar: "انتهاء شهادة المرور", en: "Traffic certificate expiry" },
  { key: "customsCertExpiryDate", ar: "انتهاء الشهادة الجمركية", en: "Customs certificate expiry" },
  { key: "importLicenseExpiryDate", ar: "انتهاء رخصة الاستيراد", en: "Import license expiry" },
];

// رابط "تحديث البيانات" يفتح القسم المطلوب ويحط المؤشر على التاريخ نفسه
const LICENSE_FOCUS: Record<keyof LicenseAlertRow & string, { section: string; field: string } | undefined> = {
  id: undefined,
  commercialNameAr: undefined,
  licenseNumber: undefined,
  licenseExpiryDate: { section: "commercial_license", field: "licenseExpiryDate" },
  fireLicenseExpiryDate: { section: "fire_safety", field: "expiryDate" },
  healthLicenseExpiryDate: { section: "health_license", field: "expiryDate" },
  chamberOfCommerceExpiryDate: { section: "chamber_commerce", field: "expiryDate" },
  advertisingLicenseExpiryDate: { section: "advertising", field: "expiryDate" },
  trafficCertExpiryDate: { section: "traffic_cert", field: "expiryDate" },
  customsCertExpiryDate: { section: "customs_cert", field: "expiryDate" },
  importLicenseExpiryDate: { section: "import_license", field: "endDate" },
};

export function licenseFocusQuery(key: string) {
  const target = LICENSE_FOCUS[key as keyof typeof LICENSE_FOCUS];
  return target ? `?section=${target.section}&focus=${target.field}` : "";
}

export const WORK_INJURY_FOCUS_QUERY = "?section=work_injury&focus=endDate";

function daysLeft(date: Date, now: Date) {
  return Math.ceil((date.getTime() - now.getTime()) / 864e5);
}

function ensureDate(value: Date | string) {
  return value instanceof Date ? value : new Date(value);
}

function dedupeAlerts(alerts: ExpiryAlertItem[]) {
  const seen = new Set<string>();
  return alerts.filter((alert) => {
    const key = [alert.category, alert.entityId, alert.expiryType, alert.expiryDate.slice(0, 10)].join(":");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function makeAlert(
  category: AlertCategory,
  entityId: string,
  title: string,
  subtitle: string,
  expiryType: string,
  expiryDate: Date,
  now: Date,
  href: string,
  extraData?: {
    licenseName?: string;
    employeeNumber?: string | null;
    civilId?: string | null;
    position?: string | null;
    salary?: number | null;
    investor?: string | null;
    residencyLicenseName?: string | null;
    workPermitLicenseName?: string | null;
    phone?: string | null;
    mainLicenseName?: string | null;
    authorizedSigner?: string | null;
  },
): ExpiryAlertItem {
  return {
    id: `${category}-${entityId}-${expiryType}-${expiryDate.toISOString().slice(0, 10)}`,
    category,
    entityId,
    title,
    subtitle,
    expiryType,
    expiryDate: expiryDate.toISOString(),
    daysLeft: daysLeft(expiryDate, now),
    href,
    ...extraData,
  };
}

export async function getExpiryAlertsData(session: SessionUser, companyId: string, locale: AlertLocale = "ar") {
  const en = locale === "en";
  const branchIds = getAccessibleBranchIds(session, companyId);
  const now = new Date();
  const in60 = new Date(now.getTime() + EMPLOYEE_VEHICLE_WINDOW_DAYS * 864e5);
  const in90 = new Date(now.getTime() + LICENSE_WINDOW_DAYS * 864e5);

  const canViewEmployees =
    hasPermission(session, "HR", "VIEW", { companyId }) ||
    hasPermission(session, "DELIVERY_HR", "VIEW", { companyId }) ||
    hasPermission(session, "CAR_WASH_HR", "VIEW", { companyId });
  const canUpdateEmployees =
    hasPermission(session, "HR", "UPDATE", { companyId }) ||
    hasPermission(session, "DELIVERY_HR", "UPDATE", { companyId }) ||
    hasPermission(session, "CAR_WASH_HR", "UPDATE", { companyId });
  const canViewVehicles = hasPermission(session, "VEHICLES", "VIEW", { companyId });
  const canUpdateVehicles = hasPermission(session, "VEHICLES", "UPDATE", { companyId });
  const canViewLicenses = hasPermission(session, "LICENSES", "VIEW", { companyId });

  const employeeWhere =
    branchIds.length > 0 ? { companyId, branchId: { in: branchIds }, isActive: true, isDeleted: false } : { companyId, isActive: true, isDeleted: false };
  const vehicleWhere =
    branchIds.length > 0 ? { companyId, branchId: { in: branchIds }, isActive: true } : { companyId, isActive: true };
  const licenseWhere =
    branchIds.length > 0
      ? { companyId, branchId: { in: branchIds }, status: { not: "CANCELLED" } }
      : { companyId, status: { not: "CANCELLED" } };

  const [employees, vehicles, licenses, workInjuryInsurances] = await Promise.all([
    canViewEmployees
      ? prisma.employee.findMany({
          where: employeeWhere,
          select: {
            id: true,
            employeeNumber: true,
            nameAr: true,
            civilId: true,
            type: true,
            baseSalary: true,
            phone: true,
            residencyExpiry: true,
            licenseExpiry: true,
            healthCardExpiryDate: true,
            passportExpiryDate: true,
            municipalityCardExpiryDate: true,
            visaExpiryDate: true,
            position: { select: { nameAr: true, nameEn: true } },
            investor: { select: { nameAr: true, nameEn: true } },
            license: { select: { commercialNameAr: true, managerName: true } },
            residencyLicense: { select: { commercialNameAr: true } },
            workPermitLicense: { select: { commercialNameAr: true } },
          },
          orderBy: { nameAr: "asc" },
        })
      : Promise.resolve([] as EmployeeAlertRow[]),
    canViewVehicles
      ? prisma.vehicle.findMany({
          where: vehicleWhere,
          select: {
            id: true,
            plateNumber: true,
            vehicleNumber: true,
            make: true,
            model: true,
            insuranceExpiry: true,
            insuranceExpiryDate: true,
            registrationExpiry: true,
            municipalityCardExpiryDate: true,
            advertisingCardExpiryDate: true,
            foodLicenseExpiryDate: true,
          },
          orderBy: { plateNumber: "asc" },
        })
      : Promise.resolve([] as VehicleAlertRow[]),
    canViewLicenses
      ? prisma.license.findMany({
          where: licenseWhere,
          select: {
            id: true,
            commercialNameAr: true,
            licenseNumber: true,
            licenseExpiryDate: true,
            fireLicenseExpiryDate: true,
            healthLicenseExpiryDate: true,
            chamberOfCommerceExpiryDate: true,
            advertisingLicenseExpiryDate: true,
            trafficCertExpiryDate: true,
            customsCertExpiryDate: true,
            importLicenseExpiryDate: true,
          },
          orderBy: { commercialNameAr: "asc" },
        })
      : Promise.resolve([] as LicenseAlertRow[]),
    canViewLicenses
      ? prisma.workInjuryInsurance.findMany({
          where: { endDate: { not: null }, license: licenseWhere },
          select: { id: true, year: true, quarter: true, endDate: true, license: { select: { id: true, commercialNameAr: true, licenseNumber: true } } },
          orderBy: [{ year: "desc" }, { quarter: "desc" }],
        })
      : Promise.resolve([] as { id: string; year: number; quarter: number; endDate: Date | null; license: { id: string; commercialNameAr: string; licenseNumber: string } }[]),
  ]);

  const employeeAlerts = dedupeAlerts(
    employees.flatMap((employee: EmployeeAlertRow) =>
      EMPLOYEE_TYPES.flatMap(({ key, ar, en: enLabel }: TypeDef<EmployeeAlertRow>) => {
        const date = employee[key] as Date | null;
        if (!date || date > in60) return [];
        const expiryDate = ensureDate(date);
        const typeLabel = EMPLOYEE_TYPE_LABELS[employee.type]?.[locale] ?? employee.type;

        // تحديد الترخيص المناسب حسب نوع الانتهاء
        let licenseName: string | undefined;
        if (key === "residencyExpiry" && employee.residencyLicense) {
          licenseName = employee.residencyLicense.commercialNameAr;
        } else if (employee.license) {
          licenseName = employee.license.commercialNameAr;
        } else if (employee.workPermitLicense) {
          licenseName = employee.workPermitLicense.commercialNameAr;
        }

        return [
          makeAlert(
            "employee",
            employee.id,
            employee.nameAr,
            typeLabel,
            en ? enLabel : ar,
            expiryDate,
            now,
            canUpdateEmployees
              ? `/dashboard/companies/${companyId}/hr/employees/${employee.id}/edit?focus=${String(key)}`
              : `/dashboard/companies/${companyId}/hr/employees/${employee.id}`,
            {
              licenseName,
              employeeNumber: employee.employeeNumber,
              civilId: employee.civilId,
              position: employee.position ? (en ? employee.position.nameEn || employee.position.nameAr : employee.position.nameAr) : null,
              salary: employee.baseSalary ? Number(employee.baseSalary) : null,
              investor: employee.investor ? (en ? employee.investor.nameEn || employee.investor.nameAr : employee.investor.nameAr) : null,
              residencyLicenseName: employee.residencyLicense?.commercialNameAr ?? null,
              workPermitLicenseName: employee.workPermitLicense?.commercialNameAr ?? null,
              phone: employee.phone,
              mainLicenseName: employee.license?.commercialNameAr ?? null,
              authorizedSigner: employee.license?.managerName ?? null,
            },
          ),
        ];
      }),
    ),
  );

  const vehicleAlerts = dedupeAlerts(
    vehicles.flatMap((vehicle: VehicleAlertRow) =>
      VEHICLE_TYPES.flatMap(({ key, ar, en: enLabel }: TypeDef<VehicleAlertRow>) => {
        const date = vehicle[key];
        if (!date || date > in60) return [];
        const expiryDate = ensureDate(date);
        const description = [
          vehicle.vehicleNumber ?? (en ? "No number" : "بدون رقم"),
          [vehicle.make, vehicle.model].filter(Boolean).join(" ") || (en ? "No model" : "بدون موديل"),
        ].join(" • ");
        return [
          makeAlert(
            "vehicle",
            vehicle.id,
            vehicle.plateNumber,
            description,
            en ? enLabel : ar,
            expiryDate,
            now,
            canUpdateVehicles
              ? `/dashboard/companies/${companyId}/vehicles?edit=${vehicle.id}&focus=${key === "insuranceExpiryDate" ? "insuranceExpiry" : String(key)}`
              : `/dashboard/companies/${companyId}/vehicles/${vehicle.id}`,
          ),
        ];
      }),
    ),
  );

  const licenseAlerts = dedupeAlerts(
    licenses.flatMap((license: LicenseAlertRow) =>
      LICENSE_TYPES.flatMap(({ key, ar, en: enLabel }: TypeDef<LicenseAlertRow>) => {
        const date = license[key];
        if (!date || date > in90) return [];
        const expiryDate = ensureDate(date);
        return [
          makeAlert(
            "license",
            license.id,
            license.commercialNameAr,
            en ? `License no: ${license.licenseNumber}` : `رقم الترخيص: ${license.licenseNumber}`,
            en ? enLabel : ar,
            expiryDate,
            now,
            `/dashboard/companies/${companyId}/licenses/${license.id}${licenseFocusQuery(String(key))}`,
          ),
        ];
      }),
    ),
  );

  const workInjuryAlerts = dedupeAlerts(
    workInjuryInsurances.flatMap((insurance) => {
      if (!insurance.endDate || insurance.endDate > in90) return [];
      return [makeAlert(
        "license",
        insurance.id,
        insurance.license.commercialNameAr,
        en ? `License no: ${insurance.license.licenseNumber}` : `\u0631\u0642\u0645 \u0627\u0644\u062a\u0631\u062e\u064a\u0635: ${insurance.license.licenseNumber}`,
        en ? `Work injury insurance — ${insurance.year} Q${insurance.quarter}` : `\u062a\u0623\u0645\u064a\u0646 \u0625\u0635\u0627\u0628\u0627\u062a \u0627\u0644\u0639\u0645\u0644 — ${insurance.year} Q${insurance.quarter}`,
        ensureDate(insurance.endDate),
        now,
        `/dashboard/companies/${companyId}/licenses/${insurance.license.id}${WORK_INJURY_FOCUS_QUERY}`,
      )];
    }),
  );

  const permitAlerts = (canViewEmployees ? await permitsToRenew([companyId], branchIds) : []).map((permit) => ({
    ...makeAlert("employee", permit.employeeId, permit.employee.nameAr, en ? `Sponsor file: ${permit.sponsorFileNumber}` : `ملف الشركة: ${permit.sponsorFileNumber}`, en ? "Temporary work permit expiry" : "انتهاء إذن عمل مؤقت", permit.endDate, now, `/dashboard/companies/${companyId}/hr/temporary-permits`, {
      employeeNumber: permit.employee.employeeNumber, civilId: permit.employee.civilId, phone: permit.employee.phone, salary: permit.employee.baseSalary ? Number(permit.employee.baseSalary) : null,
    }),
    daysLeft: permit.daysLeft,
  }));

  return [...employeeAlerts, ...permitAlerts, ...vehicleAlerts, ...licenseAlerts, ...workInjuryAlerts].sort((a, b) => {
    if (a.daysLeft !== b.daysLeft) return a.daysLeft - b.daysLeft;
    return new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime();
  });
}
