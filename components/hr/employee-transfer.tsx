"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeftRight, IdCard } from "lucide-react";

type Overview = { companyId: string; companies: { id: string; nameAr: string; nameEn?: string | null }[]; history: { id: string; from: string; to: string; date: string; serviceMode: string; reason: string | null }[] };
type Plan = { blockers: string[]; notes: string[]; licenses: { id: string; commercialNameAr: string; licenseNumber: string; isMainLicense: boolean }[]; branches: { id: string; nameAr: string }[] };

const copy = {
  ar: {
    open: "نقل لشركة أخرى", title: "نقل الموظف لشركة أخرى", company: "الشركة الجديدة", choose: "اختر الشركة", date: "تاريخ النقل", branch: "الفرع", noBranch: "بدون فرع",
    license: "الترخيص الجديد", noLicense: "بدون ترخيص", residency: "نقل الإقامة على الترخيص الجديد", permit: "نقل إذن العمل على الترخيص الجديد", reason: "سبب النقل (اختياري)",
    intro: "رواتبه الجاية هتتحسب على الشركة الجديدة. الرواتب والقيود القديمة هتفضل في حسابات الشركة الحالية.",
    blocked: "مينفعش يتنقل قبل ما تخلّص دول:", notes: "خد بالك:", cancel: "إلغاء", close: "إغلاق", confirm: "تأكيد النقل", loading: "جاري المراجعة...", failed: "تعذر النقل", history: "نقل سابق", from: "من", to: "إلى",
    service: "مكافأة نهاية الخدمة", split: "تتقسم بين الشركتين", splitHint: "خدمة واحدة متصلة، وكل شركة تتحمل نصيبها حسب المدة اللي اشتغلها فيها.", fresh: "مدة جديدة في الشركة الجديدة", freshHint: "خدمته في الشركة الحالية تنتهي بتاريخ النقل على راتبه الحالي، ويبدأ من الصفر في الجديدة. أي مدة أقل من سنة مالهاش مكافأة.",
    civil: "ما تنساش تحدّث البطاقة المدنية للموظف بعد النقل، وارفع صورة البطاقة الجديدة في ملفه.", done: "تم النقل.", edit: "تحديث البيانات",
  },
  en: {
    open: "Transfer to another company", title: "Transfer employee to another company", company: "New company", choose: "Choose company", date: "Transfer date", branch: "Branch", noBranch: "No branch",
    license: "New license", noLicense: "No license", residency: "Move residency to the new license", permit: "Move work permit to the new license", reason: "Reason (optional)",
    intro: "Future salaries are charged to the new company. Past salaries and entries stay in the current company's books.",
    blocked: "Close these before the transfer:", notes: "Please note:", cancel: "Cancel", close: "Close", confirm: "Confirm transfer", loading: "Checking...", failed: "Unable to transfer", history: "Earlier transfer", from: "from", to: "to",
    service: "End-of-service indemnity", split: "Shared by both companies", splitHint: "One continuous service; each company bears its share by the time worked there.", fresh: "New service in the new company", freshHint: "Service in the current company ends on the transfer date at the current salary, and starts from zero in the new one. A period under one year earns no indemnity.",
    civil: "Don't forget to update the employee's Civil ID after the transfer and upload the new card to their file.", done: "Transferred.", edit: "Update details",
  },
};

/** Transfer button, its dialog, and the employee's earlier transfers. Hidden without the right to transfer. */
export function EmployeeTransfer({ employeeId, employeeName, locale }: { employeeId: string; employeeName: string; locale: "ar" | "en" }) {
  const t = copy[locale]; const router = useRouter(); const endpoint = `/api/hr/employees/${employeeId}/transfer`;
  const [overview, setOverview] = useState<Overview | null>(null); const [open, setOpen] = useState(false);
  const [toCompanyId, setToCompanyId] = useState(""); const [plan, setPlan] = useState<Plan | null>(null);
  const [licenseId, setLicenseId] = useState(""); const [error, setError] = useState(""); const [busy, setBusy] = useState(false); const [justMoved, setJustMoved] = useState(false);
  const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);

  useEffect(() => { setJustMoved(new URLSearchParams(window.location.search).has("transferred")); }, []);
  useEffect(() => { fetch(endpoint, { cache: "no-store" }).then((r) => r.json()).then((b) => { if (b.success) setOverview(b.data); }).catch(() => {}); }, [endpoint]);

  useEffect(() => {
    setPlan(null); setLicenseId(""); setError("");
    if (!toCompanyId) return;
    let current = true;
    fetch(`${endpoint}?toCompanyId=${encodeURIComponent(toCompanyId)}`, { cache: "no-store" }).then((r) => r.json()).then((b) => {
      if (!current) return;
      if (!b.success) { setError(b.error || t.failed); return; }
      const next = b.data as Plan; setPlan(next); setLicenseId(next.licenses.find((l) => l.isMainLicense)?.id ?? "");
    }).catch(() => { if (current) setError(t.failed); });
    return () => { current = false; };
  }, [toCompanyId, endpoint, t.failed]);

  function close() { if (!busy) { setOpen(false); setToCompanyId(""); } }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy || !plan || plan.blockers.length) return;
    const form = new FormData(event.currentTarget); setBusy(true); setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ toCompanyId, date: form.get("date"), branchId: form.get("branchId") || null, licenseId: licenseId || null, moveResidency: !!licenseId && form.get("moveResidency") === "on", moveWorkPermit: !!licenseId && form.get("moveWorkPermit") === "on", serviceMode: form.get("serviceMode"), reason: form.get("reason") }) });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.success) throw new Error(body?.error || t.failed);
      router.push(`/dashboard/companies/${body.data.companyId}/hr/employees/${employeeId}?transferred=1`);
    } catch (failure) { setError(failure instanceof Error ? failure.message : t.failed); setBusy(false); }
  }

  if (!overview) return null;
  const civilReminder = <span className="flex items-start gap-2"><IdCard size={20} className="mt-0.5 shrink-0" /><b>{t.civil}</b></span>;
  const label = "flex flex-col gap-1 text-sm font-bold";
  return (
    <>
      {overview.companies.length > 0 && <button type="button" onClick={() => setOpen(true)} className="flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium hover:bg-muted"><ArrowLeftRight size={14} />{t.open}</button>}
      {justMoved && <div role="status" className="order-last basis-full rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{civilReminder}<p className="mt-1">{t.done} <Link href={`/dashboard/companies/${overview.companyId}/hr/employees/${employeeId}/edit`} className="font-bold underline">{t.edit}</Link></p></div>}
      {overview.history.map((move) => <p key={move.id} className="order-last basis-full text-xs text-muted-foreground">{t.history} {move.date}: {t.from} {move.from} {t.to} {move.to} ({t.service}: {move.serviceMode === "NEW" ? t.fresh : t.split}){move.reason ? ` — ${move.reason}` : ""}</p>)}
      {open && (
        <div className="fixed inset-0 z-50 !m-0 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
          <div role="dialog" aria-modal="true" aria-labelledby="transfer-title" className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card p-5 shadow-xl sm:rounded-2xl">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div><h2 id="transfer-title" className="text-lg font-extrabold">{t.title}</h2><p className="text-sm text-muted-foreground">{employeeName}</p></div>
              <button type="button" aria-label={t.close} disabled={busy} onClick={close} className="flex h-10 w-10 items-center justify-center rounded-full border text-xl">×</button>
            </div>
            <form onSubmit={submit} className="space-y-3">
              <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{civilReminder}</div>
              <p className="text-sm">{t.intro}</p>
              <label className={label}>{t.company}
                <select required autoFocus value={toCompanyId} disabled={busy} onChange={(e) => setToCompanyId(e.target.value)} className="input-field w-full">
                  <option value="">{t.choose}</option>
                  {overview.companies.map((c) => <option key={c.id} value={c.id}>{locale === "en" ? c.nameEn || c.nameAr : c.nameAr}</option>)}
                </select>
              </label>
              {toCompanyId && !plan && !error && <p className="text-sm text-muted-foreground">{t.loading}</p>}
              {plan && plan.blockers.length > 0 && <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800"><b>{t.blocked}</b><ul className="mt-1 list-disc space-y-1 ps-5">{plan.blockers.map((b) => <li key={b}>{b}</li>)}</ul></div>}
              {plan && plan.blockers.length === 0 && (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className={label}>{t.date}<input name="date" type="date" required max={today} defaultValue={today} className="input-field w-full" /></label>
                    <label className={label}>{t.branch}<select name="branchId" className="input-field w-full"><option value="">{t.noBranch}</option>{plan.branches.map((b) => <option key={b.id} value={b.id}>{b.nameAr}</option>)}</select></label>
                  </div>
                  <label className={label}>{t.license}<select value={licenseId} onChange={(e) => setLicenseId(e.target.value)} className="input-field w-full"><option value="">{t.noLicense}</option>{plan.licenses.map((l) => <option key={l.id} value={l.id}>{l.commercialNameAr} ({l.licenseNumber})</option>)}</select></label>
                  {licenseId && <div className="space-y-2 text-sm">
                    <label className="flex items-center gap-2"><input name="moveResidency" type="checkbox" className="h-4 w-4" />{t.residency}</label>
                    <label className="flex items-center gap-2"><input name="moveWorkPermit" type="checkbox" className="h-4 w-4" />{t.permit}</label>
                  </div>}
                  <fieldset className="space-y-2">
                    <legend className="mb-1 text-sm font-bold">{t.service}</legend>
                    {([["SPLIT", t.split, t.splitHint], ["NEW", t.fresh, t.freshHint]] as const).map(([value, name, hint]) => (
                      <label key={value} className="flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-sm has-[:checked]:border-slate-900 has-[:checked]:bg-muted/50">
                        <input type="radio" name="serviceMode" value={value} required className="mt-1 h-4 w-4" /><span><b className="block">{name}</b><span className="text-xs text-muted-foreground">{hint}</span></span>
                      </label>
                    ))}
                  </fieldset>
                  <label className={label}>{t.reason}<input name="reason" maxLength={500} className="input-field w-full" /></label>
                  <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900"><b>{t.notes}</b><ul className="mt-1 list-disc space-y-1 ps-5">{plan.notes.map((n) => <li key={n}>{n}</li>)}</ul></div>
                </>
              )}
              {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{error}</p>}
              <div className="grid grid-cols-2 gap-2">
                <button type="button" disabled={busy} onClick={close} className="rounded-xl border p-3 font-bold">{t.cancel}</button>
                <button disabled={busy || !plan || plan.blockers.length > 0} className="rounded-xl bg-slate-900 p-3 font-bold text-white disabled:opacity-50">{busy ? "..." : t.confirm}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
