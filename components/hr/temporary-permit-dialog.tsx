"use client";

import { FormEvent, useState } from "react";
import { kuwaitToday, permitEndDate, PERMIT_MONTHS, type PermitStatus } from "@/lib/hr/temporary-permit-dates";

export type PermitRow = {
  id: string; employeeId: string; nameAr: string; civilId: string | null; phone: string | null; salary: number; sponsorFileNumber: string; durationMonths: number; startDate: string; endDate: string; endedAt: string | null; notes: string | null; isActive: boolean; status: PermitStatus; daysLeft: number;
  earlier: { id: string; durationMonths: number; startDate: string; endDate: string; sponsorFileNumber: string }[];
};
export type PermitTask = { mode: "add" } | { mode: "renew" | "edit" | "end"; row: PermitRow };

const copy = {
  ar: {
    titles: { add: "إذن عمل مؤقت جديد", renew: "تجديد إذن العمل", edit: "تعديل إذن العمل", end: "إنهاء إذن العمل" },
    name: "اسم الموظف", civil: "الرقم المدني", civilHint: "12 رقم", file: "رقم ملف الشركة (صاحبة الإقامة)", type: "نوع الموظف", phone: "رقم الهاتف (اختياري)", salary: "الراتب الشهري (د.ك)", duration: "مدة إذن العمل", start: "تاريخ البداية", end: "تاريخ النهاية", auto: "بيتحسب من المدة", notes: "ملاحظات (اختياري)",
    payroll: "هينزل في مسير رواتب الشركة زي أي موظف.", months: { 1: "شهر", 3: "3 شهور", 6: "6 شهور", 12: "سنة" } as Record<number, string>,
    endDate: "تاريخ الإنهاء", after: "وضع الموظف بعد الإذن", leaves: "ساب الشغل", leavesHint: "هيبقى غير نشط ومش هيظهر في مسير الرواتب. لو ليه راتب لسه ما اتعملش، اعمله قبل الإنهاء، وراجع السلف والعهد اللي عليه.", stays: "مكمّل كموظف عادي", staysHint: "إقامته اتحولت على الشركة، وهيفضل نشط وفي مسير الرواتب.",
    exists: (name: string, active: boolean) => `الرقم المدني ده مسجل في الشركة باسم «${name}»${active ? "" : " (غير نشط)"}. ${active ? "تضيف الإذن على ملفه الحالي؟" : "ترجّعه نشط وتضيف الإذن على ملفه؟"} اسمه هيفضل زي ما هو، وراتبه هيبقى الراتب المكتوب هنا.`, attach: "أيوه، ضيف على ملفه",
    cancel: "إلغاء", close: "إغلاق", save: "حفظ", confirm: "تأكيد الإنهاء", failed: "تعذر الحفظ",
    types: { OFFICE_EMPLOYEE: "موظف مكتب", DELIVERY_ADMIN: "إداري توصيل", ACCOUNTANT: "محاسب", MANDOUB: "مندوب", OFFICE_BOY: "عامل خدمات", OTHER: "عامل / أخرى" } as Record<string, string>,
  },
  en: {
    titles: { add: "New temporary work permit", renew: "Renew work permit", edit: "Edit work permit", end: "End work permit" },
    name: "Employee name", civil: "Civil ID", civilHint: "12 digits", file: "Sponsor company file number", type: "Employee type", phone: "Phone (optional)", salary: "Monthly salary (KWD)", duration: "Permit duration", start: "Start date", end: "End date", auto: "Worked out from the duration", notes: "Notes (optional)",
    payroll: "Included in the company's payroll like any employee.", months: { 1: "1 month", 3: "3 months", 6: "6 months", 12: "1 year" } as Record<number, string>,
    endDate: "End date", after: "After the permit", leaves: "Leaves work", leavesHint: "Becomes inactive and drops out of payroll. Record any unpaid salary first, and check advances and custody.", stays: "Stays as a regular employee", staysHint: "Residency moved to this company; stays active and on payroll.",
    exists: (name: string, active: boolean) => `This Civil ID is already recorded here as “${name}”${active ? "" : " (inactive)"}. ${active ? "Add the permit to that file?" : "Reactivate them and add the permit?"} The name stays; the salary becomes the one entered here.`, attach: "Yes, add to that file",
    cancel: "Cancel", close: "Close", save: "Save", confirm: "Confirm", failed: "Unable to save",
    types: { OFFICE_EMPLOYEE: "Office employee", DELIVERY_ADMIN: "Delivery admin", ACCOUNTANT: "Accountant", MANDOUB: "Mandoub", OFFICE_BOY: "Office boy", OTHER: "Worker / other" } as Record<string, string>,
  },
};
const iso = (date: Date) => date.toISOString().slice(0, 10);

/** Adds, renews, corrects or ends a temporary work permit. */
export function PermitDialog({ task, companyId, types, locale, onClose, onDone }: { task: PermitTask; companyId: string; types: string[]; locale: "ar" | "en"; onClose: () => void; onDone: () => void }) {
  const t = copy[locale]; const { mode } = task; const row = task.mode === "add" ? null : task.row; const today = iso(kuwaitToday());
  const [months, setMonths] = useState(row?.durationMonths ?? 0);
  const [start, setStart] = useState(() => (row && mode === "renew" ? iso(new Date(Date.parse(row.endDate) + 86400000)) : row?.startDate ?? today));
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [existing, setExisting] = useState<{ nameAr: string; isActive: boolean } | null>(null);
  const startDate = new Date(start); const end = months && !Number.isNaN(startDate.getTime()) ? iso(permitEndDate(startDate, months)) : "";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    const values = Object.fromEntries(new FormData(event.currentTarget)); setBusy(true); setError("");
    const body = mode === "add" ? { ...values, companyId, attachExisting: !!existing } : mode === "end" ? { action: "END", date: values.date, staysEmployed: values.after === "stays" } : { ...values, action: mode.toUpperCase() };
    try {
      const response = await fetch(`/api/hr/temporary-permits${row ? `/${row.id}` : ""}`, { method: row ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json().catch(() => null);
      if (result?.existing) { setExisting(result.existing); setBusy(false); return; }
      if (!response.ok || !result?.success) throw new Error(result?.error || t.failed);
      onDone();
    } catch (failure) { setError(failure instanceof Error ? failure.message : t.failed); setBusy(false); }
  }

  const label = "flex flex-col gap-1 text-sm font-bold"; const field = "input-field w-full font-normal"; const choice = "flex min-h-11 cursor-pointer items-center justify-center rounded-xl border text-sm font-bold has-[:checked]:border-slate-900 has-[:checked]:bg-slate-900 has-[:checked]:text-white has-[:focus-visible]:ring-2";
  return (
    <div className="fixed inset-0 z-50 !m-0 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" onKeyDown={(e) => { if (e.key === "Escape" && !busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="permit-title" className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card p-5 shadow-xl sm:rounded-2xl">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div><h2 id="permit-title" className="text-lg font-extrabold">{t.titles[mode]}</h2>{row && <p className="text-sm text-muted-foreground">{row.nameAr} · {row.startDate} ← {row.endDate}</p>}</div>
          <button type="button" aria-label={t.close} disabled={busy} onClick={onClose} className="flex h-10 w-10 items-center justify-center rounded-full border text-xl">×</button>
        </div>
        {/* A changed Civil ID is a different person, so the question about the existing file no longer applies. */}
        <form onSubmit={submit} onChange={(e) => { if ((e.target as unknown as HTMLInputElement).name === "civilId") setExisting(null); }} className="grid gap-3 sm:grid-cols-2">
          {mode === "add" && <>
            <label className={`${label} sm:col-span-2`}>{t.name}<input name="nameAr" required minLength={2} maxLength={191} autoFocus className={field} /></label>
            <label className={label}>{t.civil}<input name="civilId" required inputMode="numeric" pattern="\d{12}" maxLength={12} title={t.civilHint} placeholder={t.civilHint} dir="ltr" className={field} /></label>
            <label className={label}>{t.salary}<input name="salary" required type="number" min="0.001" step="0.001" inputMode="decimal" dir="ltr" className={field} /></label>
            <label className={label}>{t.type}<select name="type" defaultValue="OTHER" className={field}>{types.map((type) => <option key={type} value={type}>{t.types[type] ?? type}</option>)}</select></label>
            <label className={label}>{t.phone}<input name="phone" type="tel" maxLength={50} dir="ltr" className={field} /></label>
          </>}
          {mode !== "end" ? <>
            <label className={`${label} sm:col-span-2`}>{t.file}<input name="sponsorFileNumber" required maxLength={100} defaultValue={row?.sponsorFileNumber} className={field} /></label>
            <fieldset className="sm:col-span-2"><legend className="mb-1 text-sm font-bold">{t.duration}</legend>
              <div className="grid grid-cols-4 gap-2">{PERMIT_MONTHS.map((value) => <label key={value} className={choice}><input type="radio" name="durationMonths" value={value} required checked={months === value} onChange={() => setMonths(value)} className="sr-only" />{t.months[value]}</label>)}</div>
            </fieldset>
            <label className={label}>{t.start}<input name="startDate" type="date" required value={start} onChange={(e) => setStart(e.target.value)} className={field} /></label>
            <label className={label}>{t.end}<input type="date" value={end} readOnly tabIndex={-1} aria-describedby="permit-auto" className={`${field} bg-muted`} /><span id="permit-auto" className="text-xs font-normal text-muted-foreground">{t.auto}</span></label>
            <label className={`${label} sm:col-span-2`}>{t.notes}<input name="notes" maxLength={1000} defaultValue={mode === "edit" ? row?.notes ?? "" : ""} className={field} /></label>
          </> : <>
            <label className={`${label} sm:col-span-2`}>{t.endDate}<input name="date" type="date" required min={row!.startDate} max={today} defaultValue={row!.endDate < today ? row!.endDate : today} className={field} /></label>
            <fieldset className="space-y-2 sm:col-span-2"><legend className="mb-1 text-sm font-bold">{t.after}</legend>
              {([["leaves", t.leaves, t.leavesHint], ["stays", t.stays, t.staysHint]] as const).map(([value, name, hint]) => <label key={value} className="flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-sm has-[:checked]:border-slate-900 has-[:checked]:bg-muted/50"><input type="radio" name="after" value={value} required className="mt-1 h-4 w-4" /><span><b className="block">{name}</b><span className="text-xs text-muted-foreground">{hint}</span></span></label>)}
            </fieldset>
          </>}
          {mode === "add" && !existing && <p className="text-xs text-muted-foreground sm:col-span-2">{t.payroll}</p>}
          {existing && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 sm:col-span-2">{t.exists(existing.nameAr, existing.isActive)}</p>}
          {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-800 sm:col-span-2">{error}</p>}
          <div className="grid grid-cols-2 gap-2 sm:col-span-2">
            <button type="button" disabled={busy} onClick={onClose} className="rounded-xl border p-3 font-bold">{t.cancel}</button>
            <button disabled={busy} className={`rounded-xl p-3 font-bold text-white disabled:opacity-60 ${mode === "end" ? "bg-red-700" : "bg-slate-900"}`}>{busy ? "..." : mode === "end" ? t.confirm : existing ? t.attach : t.save}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
