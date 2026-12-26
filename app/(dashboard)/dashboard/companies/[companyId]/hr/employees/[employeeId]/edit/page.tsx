"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Save, ChevronDown, X } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { Header } from "@/components/layout/header";
import { useLocale } from "@/components/providers/locale-provider";
import { allowsCrossCompanyLicenses } from "@/lib/hr/company-employee-rules";

interface SearchableOption { id: string; label: string; sub?: string }

interface CompanyLookup { type: string; }

interface InvestorLookup { id: string; nameAr: string; nameEn?: string | null; }

interface LicenseLookup {
  id: string;
  commercialNameAr: string;
  licenseNumber: string;
  unifiedEntityNumber?: string | null;
  isMainLicense?: boolean;
  company?: { nameAr: string };
}

function SearchableSelect({
  options, value, onChange, placeholder,
}: {
  options: SearchableOption[];
  value: string;
  onChange: (id: string) => void;
  placeholder: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.id === value);
  const filtered = query
    ? options.filter((o) =>
        o.label.toLowerCase().includes(query.toLowerCase()) ||
        (o.sub ?? "").toLowerCase().includes(query.toLowerCase())
      )
    : options;

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => { setOpen((p) => !p); setQuery(""); }}
        className="input-field w-full flex items-center justify-between text-right"
      >
        <span className={selected ? "text-foreground" : "text-muted-foreground"}>
          {selected ? (
            <span>
              {selected.label}
              {selected.sub && <span className="mr-1 text-xs text-muted-foreground">— {selected.sub}</span>}
            </span>
          ) : placeholder}
        </span>
        <span className="flex items-center gap-1">
          {value && (
            <span onClick={(e) => { e.stopPropagation(); onChange(""); }} className="rounded p-0.5 hover:bg-muted">
              <X size={12} />
            </span>
          )}
          <ChevronDown size={14} className="text-muted-foreground" />
        </span>
      </button>
      {open && (
        <div className="absolute z-50 mt-1 w-full rounded-lg border bg-card shadow-lg" style={{ maxHeight: "260px", overflow: "hidden", display: "flex", flexDirection: "column" }}>
          <div className="border-b p-2">
            <input
              autoFocus
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث بالاسم أو الرقم الموحد..."
              className="w-full rounded-md border px-3 py-1.5 text-sm outline-none focus:ring-1 focus:ring-primary"
              dir="rtl"
            />
          </div>
          <div className="overflow-y-auto">
            <button type="button" className="w-full px-3 py-2 text-right text-sm text-muted-foreground hover:bg-muted" onClick={() => { onChange(""); setOpen(false); }}>
              — {placeholder} —
            </button>
            {filtered.length === 0 ? (
              <p className="px-3 py-2 text-sm text-muted-foreground">لا توجد نتائج</p>
            ) : filtered.map((o) => (
              <button
                key={o.id}
                type="button"
                className={`w-full px-3 py-2 text-right text-sm hover:bg-muted ${o.id === value ? "bg-primary/10 font-medium text-primary" : ""}`}
                onClick={() => { onChange(o.id); setOpen(false); setQuery(""); }}
              >
                <span>{o.label}</span>
                {o.sub && <span className="mr-2 text-xs text-muted-foreground">{o.sub}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const employeeTypes = {
  ar: [
    { value: "DRIVER", label: "سائق" },
    { value: "DELIVERY_DRIVER", label: "سائق توصيل" },
    { value: "DELIVERY_ADMIN", label: "إداري توصيل" },
    { value: "CAR_WASH_DRIVER", label: "سائق غسيل" },
    { value: "CAR_WASH_WORKER", label: "عامل غسيل" },
    { value: "OFFICE_EMPLOYEE", label: "موظف مكتب" },
    { value: "ACCOUNTANT", label: "محاسب" },
    { value: "MANDOUB", label: "مندوب" },
    { value: "OFFICE_BOY", label: "عامل خدمات" },
    { value: "OTHER", label: "أخرى" },
  ],
  en: [
    { value: "DRIVER", label: "Driver" },
    { value: "DELIVERY_DRIVER", label: "Delivery Driver" },
    { value: "DELIVERY_ADMIN", label: "Delivery Admin" },
    { value: "CAR_WASH_DRIVER", label: "Car Wash Driver" },
    { value: "CAR_WASH_WORKER", label: "Car Wash Worker" },
    { value: "OFFICE_EMPLOYEE", label: "Office Employee" },
    { value: "ACCOUNTANT", label: "Accountant" },
    { value: "MANDOUB", label: "Mandoub" },
    { value: "OFFICE_BOY", label: "Office Boy" },
    { value: "OTHER", label: "Other" },
  ],
} as const;

interface FormState {
  employeeNumber: string;
  nameAr: string;
  nameEn: string;
  type: string;
  positionId: string;
  branchId: string;
  licenseId: string;
  residencyLicenseId: string;
  workPermitLicenseId: string;
  investorId: string;
  nationality: string;
  civilId: string;
  passportNumber: string;
  residencyNumber: string;
  residencyExpiry: string;
  licenseNumber: string;
  licenseExpiry: string;
  passportExpiryDate: string;
  healthCardExpiryDate: string;
  municipalityCardExpiryDate: string;
  visaNumber: string;
  visaExpiryDate: string;
  phone: string;
  residentialAddress: string;
  joinDate: string;
  baseSalary: string;
  bankAccountNumber: string;
  notes: string;
  isActive: boolean;
}

function toInputDate(value: string | null | undefined): string {
  if (!value) return "";
  try {
    return new Date(value).toISOString().slice(0, 10);
  } catch {
    return "";
  }
}

export default function EditEmployeePage() {
  const router = useRouter();
  const params = useParams<{ companyId: string; employeeId: string }>();
  const { companyId, employeeId } = params;
  const { locale } = useLocale();

  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState("");
  const [companyType, setCompanyType] = useState("OTHER");
  const [branches, setBranches] = useState<{ id: string; nameAr: string; nameEn?: string | null; unifiedEntityNumber?: string | null }[]>([]);
  const [licenses, setLicenses] = useState<LicenseLookup[]>([]);
  const [groupLicenses, setGroupLicenses] = useState<LicenseLookup[]>([]);
  const [investors, setInvestors] = useState<InvestorLookup[]>([]);
  const [positions, setPositions] = useState<{ id: string; nameAr: string; nameEn?: string | null }[]>([]);
  const [additionalLicenseIds, setAdditionalLicenseIds] = useState<string[]>([]);
  const [employmentEntity, setEmploymentEntity] = useState<"company" | "investor">("company");
  const [form, setForm] = useState<FormState>({
    employeeNumber: "",
    nameAr: "",
    nameEn: "",
    type: "OFFICE_EMPLOYEE",
    positionId: "",
    branchId: "",
    licenseId: "",
    residencyLicenseId: "",
    workPermitLicenseId: "",
    investorId: "",
    nationality: "",
    civilId: "",
    passportNumber: "",
    residencyNumber: "",
    residencyExpiry: "",
    licenseNumber: "",
    licenseExpiry: "",
    passportExpiryDate: "",
    healthCardExpiryDate: "",
    municipalityCardExpiryDate: "",
    visaNumber: "",
    visaExpiryDate: "",
    phone: "",
    residentialAddress: "",
    joinDate: "",
    baseSalary: "",
    bankAccountNumber: "",
    notes: "",
    isActive: true,
  });
  const showAdditionalLicenses = allowsCrossCompanyLicenses(companyType);
  const selectableLicenseOptions = [
    ...licenses.map((license) => ({
      id: license.id,
      label: `${license.commercialNameAr} (${license.licenseNumber})`,
      sub: [
        license.isMainLicense === false ? "فرعي" : "رئيسي",
        license.unifiedEntityNumber ?? undefined,
      ]
        .filter(Boolean)
        .join(" • "),
    })),
    ...(showAdditionalLicenses
      ? groupLicenses
          .filter((license) => !licenses.some((item) => item.id === license.id))
          .map((license) => ({
            id: license.id,
            label: `${license.commercialNameAr} (${license.licenseNumber})`,
            sub: [
              license.company?.nameAr ? `[${license.company.nameAr}]` : undefined,
              license.isMainLicense === false ? "فرعي" : "رئيسي",
              license.unifiedEntityNumber ?? undefined,
            ]
              .filter(Boolean)
              .join(" • "),
          }))
      : []),
  ];

  const investorOptions = investors.map((inv) => ({
    id: inv.id,
    label: locale === "en" ? inv.nameEn ?? inv.nameAr : inv.nameAr,
  }));

  const load = useCallback(async () => {
    try {
      const [employeeRes, companyRes, branchesRes, licensesRes, groupRes, investorsRes, positionsRes] = await Promise.all([
        fetch(`/api/hr/employees/${employeeId}`),
        fetch(`/api/companies/${companyId}`),
        fetch(`/api/companies/${companyId}/branches`),
        fetch(`/api/licenses?companyId=${companyId}`),
        fetch(`/api/licenses?groupWide=true&excludeCompanyId=${companyId}`),
        fetch(`/api/investors?companyId=${companyId}`),
        fetch(`/api/hr/positions?companyId=${companyId}`),
      ]);
      const employeePayload = await employeeRes.json();
      const companyPayload = await companyRes.json();
      const branchesPayload = await branchesRes.json();
      const licensesPayload = await licensesRes.json();
      const groupPayload = await groupRes.json();
      const investorsPayload = await investorsRes.json();
      const positionsPayload = await positionsRes.json();

      if (companyPayload.success) setCompanyType((companyPayload.data as CompanyLookup).type);
      if (branchesPayload.success) setBranches(branchesPayload.data);
      if (licensesPayload.success) setLicenses(licensesPayload.data);
      if (groupPayload.success) setGroupLicenses(groupPayload.data);
      if (investorsPayload.success) {
        // The employee's current investor may not be linked to this company (e.g. after companies
        // were split) — keep it selectable so saving does not drop or reject it.
        const current = employeePayload.success ? (employeePayload.data as { investor?: InvestorLookup | null }).investor : null;
        const list = investorsPayload.data as InvestorLookup[];
        setInvestors(current && !list.some((inv) => inv.id === current.id) ? [...list, current] : list);
      }
      if (positionsPayload.success) setPositions(positionsPayload.data);

      if (employeePayload.success) {
        const e = employeePayload.data;
        // تحميل التراخيص الإضافية المحفوظة
        if (e.licenseAssignments?.length) {
          setAdditionalLicenseIds(e.licenseAssignments.map((a: { licenseId: string }) => a.licenseId));
        }
        setEmploymentEntity(e.investorId ? "investor" : "company");
        setForm({
          employeeNumber: e.employeeNumber ?? "",
          nameAr: e.nameAr ?? "",
          nameEn: e.nameEn ?? "",
          type: e.type ?? "OFFICE_EMPLOYEE",
          positionId: e.positionId ?? "",
          branchId: e.branchId ?? "",
          licenseId: e.licenseId ?? "",
          residencyLicenseId: e.residencyLicenseId ?? "",
          workPermitLicenseId: e.workPermitLicenseId ?? "",
          investorId: e.investorId ?? "",
          nationality: e.nationality ?? "",
          civilId: e.civilId ?? "",
          passportNumber: e.passportNumber ?? "",
          residencyNumber: e.residencyNumber ?? "",
          residencyExpiry: toInputDate(e.residencyExpiry),
          licenseNumber: e.licenseNumber ?? "",
          licenseExpiry: toInputDate(e.licenseExpiry),
          passportExpiryDate: toInputDate(e.passportExpiryDate),
          healthCardExpiryDate: toInputDate(e.healthCardExpiryDate),
          municipalityCardExpiryDate: toInputDate(e.municipalityCardExpiryDate),
          visaNumber: e.visaNumber ?? "",
          visaExpiryDate: toInputDate(e.visaExpiryDate),
          phone: e.phone ?? "",
          residentialAddress: e.residentialAddress ?? "",
          joinDate: toInputDate(e.joinDate),
          baseSalary: e.baseSalary != null ? String(e.baseSalary) : "",
          bankAccountNumber: e.bankAccountNumber ?? "",
          notes: e.notes ?? "",
          isActive: e.isActive ?? true,
        });
      } else {
        setError(locale === "en" ? "Employee not found" : "الموظف غير موجود");
      }
    } catch {
      setError(locale === "en" ? "Failed to load employee data" : "تعذر تحميل بيانات الموظف");
    } finally {
      setFetching(false);
    }
  }, [employeeId, companyId, locale]);

  useEffect(() => {
    load();
  }, [load]);

  function setField<K extends keyof FormState>(field: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      const response = await fetch(`/api/hr/employees/${employeeId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeNumber: form.employeeNumber || undefined,
          nameAr: form.nameAr,
          nameEn: form.nameEn || undefined,
          positionId: form.positionId || null,
          branchId: form.branchId || null,
          licenseId: form.licenseId || null,
          residencyLicenseId: form.residencyLicenseId || null,
          workPermitLicenseId: form.workPermitLicenseId || null,
          investorId: form.investorId || null,
          additionalLicenseIds: showAdditionalLicenses && additionalLicenseIds.length > 0 ? additionalLicenseIds : undefined,
          nationality: form.nationality || undefined,
          civilId: form.civilId || undefined,
          passportNumber: form.passportNumber || undefined,
          residencyNumber: form.residencyNumber || undefined,
          residencyExpiry: form.residencyExpiry || undefined,
          licenseNumber: form.licenseNumber || undefined,
          licenseExpiry: form.licenseExpiry || undefined,
          passportExpiryDate: form.passportExpiryDate || null,
          healthCardExpiryDate: form.healthCardExpiryDate || null,
          municipalityCardExpiryDate: form.municipalityCardExpiryDate || null,
          visaNumber: form.visaNumber || null,
          visaExpiryDate: form.visaExpiryDate || null,
          phone: form.phone || undefined,
          residentialAddress: form.residentialAddress.trim() || null,
          joinDate: form.joinDate || undefined,
          baseSalary: form.baseSalary ? parseFloat(form.baseSalary) : undefined,
          bankAccountNumber: form.bankAccountNumber || undefined,
          notes: form.notes || undefined,
          isActive: form.isActive,
        }),
      });

      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? (locale === "en" ? "Failed to save" : "فشل في الحفظ"));
      router.push(`/dashboard/companies/${companyId}/hr/employees/${employeeId}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : locale === "en" ? "Unexpected error" : "حدث خطأ غير متوقع");
    } finally {
      setLoading(false);
    }
  }

  if (fetching) {
    return (
      <div className="page-container">
        <p className="text-muted-foreground">{locale === "en" ? "Loading..." : "جاري التحميل..."}</p>
      </div>
    );
  }

  return (
    <div>
      <Header
        title={locale === "en" ? "Edit Employee" : "تعديل بيانات الموظف"}
        subtitle={form.nameAr}
        companyId={companyId}
      />

      <div className="page-container max-w-3xl">
        <div className="mb-4 flex items-center gap-2">
          <Link
            href={`/dashboard/companies/${companyId}/hr/employees/${employeeId}`}
            className="flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowRight size={14} />
            {locale === "en" ? "Back to employee" : "العودة لملف الموظف"}
          </Link>
        </div>

        <form onSubmit={handleSubmit} className="section-card space-y-6">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
          )}

          {/* Basic Information */}
          <div>
            <h3 className="mb-4 text-sm font-bold uppercase tracking-wide text-muted-foreground">
              {locale === "en" ? "Basic information" : "البيانات الأساسية"}
            </h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "Employee code" : "رقم الموظف"}
                </label>
                <input
                  type="text"
                  value={form.employeeNumber}
                  onChange={(e) => setField("employeeNumber", e.target.value)}
                  className="input-field w-full"
                  placeholder="EMP-001"
                  dir="ltr"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "Branch" : "الفرع"}
                </label>
                <SearchableSelect
                  value={form.branchId}
                  onChange={(id) => setField("branchId", id)}
                  placeholder={locale === "en" ? "Select branch" : "اختر الفرع"}
                  options={branches.map((b) => ({
                    id: b.id,
                    label: locale === "en" ? (b.nameEn ?? b.nameAr) : b.nameAr,
                    sub: b.unifiedEntityNumber ?? undefined,
                  }))}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "License" : "الترخيص"}
                </label>
                <SearchableSelect
                  value={form.licenseId}
                  onChange={(id) => setField("licenseId", id)}
                  placeholder={locale === "en" ? "Select license" : "اختر الترخيص"}
                  options={selectableLicenseOptions}
                />
                {groupLicenses.some((license) => license.id === form.licenseId) && (
                  <p className="mt-1 text-xs text-amber-700">
                    {locale === "en"
                      ? "This license belongs to another company. The salary stays with the current company; to move the employee, use \"Transfer to another company\" on the employee's page."
                      : "الترخيص ده تبع شركة تانية. الراتب هيفضل على الشركة الحالية؛ لو عايز تنقل الموظف نفسه استخدم «نقل لشركة أخرى» من ملف الموظف."}
                  </p>
                )}
              </div>

              {showAdditionalLicenses && (
                <div className="md:col-span-2">
                  <label className="mb-1.5 block text-sm font-medium">
                    {locale === "en" ? "Additional licenses (cross-company admin)" : "تراخيص إضافية (إداري عابر للشركات)"}
                  </label>
                  <div className="rounded-lg border border-dashed border-border bg-muted/30 p-3">
                    <div className="mb-2 flex flex-wrap gap-2">
                      {additionalLicenseIds.map((licenseId) => {
                        const license = groupLicenses.find((item) => item.id === licenseId);
                        if (!license) return null;

                        return (
                          <span key={licenseId} className="flex items-center gap-1 rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
                            {license.commercialNameAr} ({license.licenseNumber})
                            <button
                              type="button"
                              onClick={() => setAdditionalLicenseIds((previous) => previous.filter((item) => item !== licenseId))}
                              className="hover:text-red-500"
                            >
                              ×
                            </button>
                          </span>
                        );
                      })}
                      {additionalLicenseIds.length === 0 && (
                        <p className="text-xs text-muted-foreground">{locale === "en" ? "No additional licenses" : "لا توجد تراخيص إضافية"}</p>
                      )}
                    </div>
                    <select
                      className="input-field w-full text-sm"
                      value=""
                      onChange={(event) => {
                        const nextLicenseId = event.target.value;
                        if (nextLicenseId && !additionalLicenseIds.includes(nextLicenseId)) {
                          setAdditionalLicenseIds((previous) => [...previous, nextLicenseId]);
                        }
                      }}
                    >
                      <option value="">{locale === "en" ? "— Add license from another company —" : "— أضف ترخيصاً من شركة أخرى —"}</option>
                      {groupLicenses
                        .filter((license) => !additionalLicenseIds.includes(license.id))
                        .map((license) => (
                          <option key={license.id} value={license.id}>
                            {license.company?.nameAr ? `[${license.company.nameAr}] ` : ""}
                            {license.commercialNameAr} ({license.licenseNumber})
                            {license.unifiedEntityNumber ? ` — ${license.unifiedEntityNumber}` : ""}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "Arabic name" : "الاسم بالعربي"} <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={form.nameAr}
                  onChange={(e) => setField("nameAr", e.target.value)}
                  className="input-field w-full"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "English name" : "الاسم بالإنجليزي"}
                </label>
                <input
                  type="text"
                  value={form.nameEn}
                  onChange={(e) => setField("nameEn", e.target.value)}
                  className="input-field w-full"
                  dir="ltr"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "Employee type" : "النوع"}
                </label>
                <select
                  value={form.type}
                  disabled={companyType === "DELIVERY" || companyType === "CAR_WASH"}
                  onChange={(e) => setField("type", e.target.value)}
                  className={`input-field w-full ${companyType === "DELIVERY" || companyType === "CAR_WASH" ? "cursor-not-allowed opacity-60" : ""}`}
                  title={companyType === "DELIVERY" || companyType === "CAR_WASH" ? (locale === "en" ? "Type cannot be changed in delivery/car wash companies" : "لا يمكن تغيير النوع في شركات التوصيل والغسيل") : ""}
                >
                  {employeeTypes[locale].map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
                {companyType === "DELIVERY" || companyType === "CAR_WASH" ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {locale === "en" ? "Type cannot be changed in delivery/car wash companies." : "لا يمكن تغيير النوع في شركات التوصيل والغسيل."}
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {locale === "en" ? "Type can be changed only if there are no financial records." : "يمكن تغيير النوع فقط إذا لم توجد سجلات محاسبية."}
                  </p>
                )}
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "Employment Entity" : "جهة العمل"}
                </label>
                <select
                  value={employmentEntity}
                  onChange={(e) => {
                    const value = e.target.value as "company" | "investor";
                    setEmploymentEntity(value);
                    if (value === "company") {
                      setField("investorId", "");
                    }
                  }}
                  className="input-field w-full"
                >
                  <option value="company">{locale === "en" ? "Company Administration" : "إدارة الشركة"}</option>
                  <option value="investor">{locale === "en" ? "Investor/Manager" : "المسئولين"}</option>
                </select>
                <p className="mt-1 text-xs text-muted-foreground">
                  {locale === "en" ? "Who manages this employee?" : "من يدير هذا الموظف؟"}
                </p>
              </div>
              {employmentEntity === "investor" ? (
                <div>
                  <label className="mb-1.5 block text-sm font-medium">
                    {locale === "en" ? "Investor/Manager" : "المسئول"}
                    {form.investorId && <span className="text-red-500"> *</span>}
                  </label>
                  <SearchableSelect
                    options={investorOptions}
                    value={form.investorId}
                    onChange={(id) => setField("investorId", id)}
                    placeholder={locale === "en" ? "— Select investor —" : "— اختر المسئول —"}
                  />
                  <p className="mt-1 text-xs text-muted-foreground">
                    {locale === "en" ? "Required if employment entity is Investor/Manager" : "إجباري إذا كانت جهة العمل هي المسئولين"}
                  </p>
                </div>
              ) : null}
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "Position (Job Title)" : "المسمى الوظيفي"}
                </label>
                <select
                  value={form.positionId}
                  onChange={(e) => setField("positionId", e.target.value)}
                  className="input-field w-full"
                >
                  <option value="">{locale === "en" ? "— No position —" : "— بدون مسمى —"}</option>
                  {positions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {locale === "en" ? p.nameEn || p.nameAr : p.nameAr}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-muted-foreground">
                  {locale === "en" ? "For admin staff, delivery staff, etc." : "لموظفي الإدارة، التوصيل، إلخ."}
                </p>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "Nationality" : "الجنسية"}
                </label>
                <input
                  type="text"
                  value={form.nationality}
                  onChange={(e) => setField("nationality", e.target.value)}
                  className="input-field w-full"
                  placeholder={locale === "en" ? "Example: Egyptian, Indian" : "مثال: مصري، هندي"}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "Phone number" : "رقم الهاتف"}
                </label>
                <input
                  type="tel"
                  value={form.phone}
                  onChange={(e) => setField("phone", e.target.value)}
                  className="input-field w-full"
                  placeholder="+965XXXXXXXX"
                  dir="ltr"
                />
              </div>
              <div>
                <label htmlFor="residentialAddress" className="mb-1.5 block text-sm font-medium">{locale === "en" ? "Residence location" : "مكان السكن"}</label>
                <input
                  id="residentialAddress"
                  value={form.residentialAddress}
                  onChange={(event) => setField("residentialAddress", event.target.value)}
                  maxLength={191}
                  className="input-field w-full"
                  placeholder={locale === "en" ? "Area / building or accommodation name" : "المنطقة / اسم المبنى أو السكن"}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "Joining date" : "تاريخ الالتحاق"}
                </label>
                <input
                  type="date"
                  value={form.joinDate}
                  onChange={(e) => setField("joinDate", e.target.value)}
                  className="input-field w-full"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "Base salary (KWD)" : "الراتب الأساسي (د.ك)"}
                </label>
                <input
                  type="number"
                  step="0.001"
                  min="0"
                  value={form.baseSalary}
                  onChange={(e) => setField("baseSalary", e.target.value)}
                  className="input-field w-full"
                  placeholder="0.000"
                  dir="ltr"
                />
              </div>
              <div className="flex items-center gap-3">
                <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                  <input
                    type="checkbox"
                    checked={form.isActive}
                    onChange={(e) => setField("isActive", e.target.checked)}
                    className="h-4 w-4 rounded border-border"
                  />
                  {locale === "en" ? "Active employee" : "موظف نشط"}
                </label>
              </div>
            </div>
          </div>

          {/* Identity & Documents */}
          <div>
            <h3 className="mb-4 text-sm font-bold uppercase tracking-wide text-muted-foreground">
              {locale === "en" ? "Identity and documents" : "الوثائق والهوية"}
            </h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "Civil ID" : "رقم البطاقة المدنية"}
                </label>
                <input
                  type="text"
                  value={form.civilId}
                  onChange={(e) => setField("civilId", e.target.value)}
                  className="input-field w-full"
                  dir="ltr"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "Passport number" : "رقم الجواز"}
                </label>
                <input
                  type="text"
                  value={form.passportNumber}
                  onChange={(e) => setField("passportNumber", e.target.value)}
                  className="input-field w-full"
                  dir="ltr"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "Residency number" : "رقم الإقامة"}
                </label>
                <input
                  type="text"
                  value={form.residencyNumber}
                  onChange={(e) => setField("residencyNumber", e.target.value)}
                  className="input-field w-full"
                  dir="ltr"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "Residency expiry date" : "تاريخ انتهاء الإقامة"}
                </label>
                <input
                  type="date"
                  name="residencyExpiry"
                  value={form.residencyExpiry}
                  onChange={(e) => setField("residencyExpiry", e.target.value)}
                  className="input-field w-full"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "Employee residency license" : "رخصة إقامة الموظف"}
                </label>
                <SearchableSelect
                  value={form.residencyLicenseId}
                  onChange={(id) => setField("residencyLicenseId", id)}
                  placeholder={locale === "en" ? "Select residency license" : "اختر رخصة الإقامة"}
                  options={selectableLicenseOptions}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "Driving license number" : "رقم الرخصة"}
                </label>
                <input
                  type="text"
                  value={form.licenseNumber}
                  onChange={(e) => setField("licenseNumber", e.target.value)}
                  className="input-field w-full"
                  dir="ltr"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "Driving license expiry" : "تاريخ انتهاء الرخصة"}
                </label>
                <input
                  type="date"
                  name="licenseExpiry"
                  value={form.licenseExpiry}
                  onChange={(e) => setField("licenseExpiry", e.target.value)}
                  className="input-field w-full"
                />
              </div>
              {(
                [
                  ["passportExpiryDate", "Passport expiry date", "تاريخ انتهاء الجواز"],
                  ["healthCardExpiryDate", "Health card expiry date", "تاريخ انتهاء كارت الصحة"],
                  ["municipalityCardExpiryDate", "Municipality card expiry date", "تاريخ انتهاء بطاقة البلدية"],
                ] as const
              ).map(([key, en, ar]) => (
                <div key={key}>
                  <label className="mb-1.5 block text-sm font-medium">{locale === "en" ? en : ar}</label>
                  <input
                    type="date"
                    name={key}
                    value={form[key]}
                    onChange={(e) => setField(key, e.target.value)}
                    className="input-field w-full"
                  />
                </div>
              ))}
              <div>
                <label className="mb-1.5 block text-sm font-medium">{locale === "en" ? "Visa number" : "رقم الفيزا"}</label>
                <input
                  type="text"
                  name="visaNumber"
                  value={form.visaNumber}
                  onChange={(e) => setField("visaNumber", e.target.value)}
                  className="input-field w-full"
                  dir="ltr"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">{locale === "en" ? "Visa expiry date" : "تاريخ انتهاء الفيزا"}</label>
                <input
                  type="date"
                  name="visaExpiryDate"
                  value={form.visaExpiryDate}
                  onChange={(e) => setField("visaExpiryDate", e.target.value)}
                  className="input-field w-full"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "Employee actual work permit" : "رخصة العمل الفعلية للموظف"}
                </label>
                <SearchableSelect
                  value={form.workPermitLicenseId}
                  onChange={(id) => setField("workPermitLicenseId", id)}
                  placeholder={locale === "en" ? "Select work permit license" : "اختر رخصة العمل"}
                  options={selectableLicenseOptions}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  {locale === "en" ? "Bank account number" : "رقم الحساب البنكي"}
                </label>
                <input
                  type="text"
                  value={form.bankAccountNumber}
                  onChange={(e) => setField("bankAccountNumber", e.target.value)}
                  className="input-field w-full"
                  dir="ltr"
                />
              </div>
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="mb-1.5 block text-sm font-medium">
              {locale === "en" ? "Notes" : "ملاحظات"}
            </label>
            <textarea
              value={form.notes}
              onChange={(e) => setField("notes", e.target.value)}
              rows={3}
              className="input-field w-full resize-none"
              placeholder={locale === "en" ? "Any additional notes..." : "أي ملاحظات إضافية..."}
            />
          </div>

          {/* Actions */}
          <div className="flex items-center gap-3 pt-2">
            <button
              type="submit"
              disabled={loading}
              className="flex items-center gap-2 rounded-lg bg-primary px-6 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              <Save size={16} />
              {loading
                ? locale === "en" ? "Saving..." : "جاري الحفظ..."
                : locale === "en" ? "Save changes" : "حفظ التعديلات"}
            </button>
            <Link
              href={`/dashboard/companies/${companyId}/hr/employees/${employeeId}`}
              className="rounded-lg border border-border px-6 py-2.5 text-sm font-medium transition-colors hover:bg-muted"
            >
              {locale === "en" ? "Cancel" : "إلغاء"}
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}
