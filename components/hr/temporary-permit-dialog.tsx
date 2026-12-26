"use client";

import { FormEvent, useEffect, useState } from "react";
import { kuwaitToday, permitEndDate, PERMIT_MONTHS, type PermitStatus } from "@/lib/hr/temporary-permit-dates";

type LicenseName = { commercialNameAr: string; licenseNumber: string };
type Candidates = { people: { id: string; nameAr: string; civilId: string | null; companyId: string; companyNameAr: string; here: boolean; workLicenseId: string | null; residency: { id: string; nameAr: string; licenseNumber: string; fileNumber: string | null } }[]; companies: { id: string; nameAr: string; licenses: { id: string; nameAr: string; licenseNumber: string; isMain: boolean }[] }[] };
export type PermitRow = {
  id: string; employeeId: string; nameAr: string; civilId: string | null; phone: string | null; salary: number; sponsorFileNumber: string; durationMonths: number; startDate: string; endDate: string; endedAt: string | null; notes: string | null; isActive: boolean; status: PermitStatus; daysLeft: number;
  worksIn: string | null; residencyCanMove: boolean; payroll: { companyId: string; nameAr: string } | null; sponsorLicense: LicenseName | null; workLicense: LicenseName | null;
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
    group: "موظف من المجموعة", outside: "إقامته بره المجموعة", find: "دور بالاسم أو الرقم المدني", pick: "الموظف", pickOne: "اختر الموظف", loading: "جاري التحميل...", none: "مفيش موظف بالبحث ده. لازم «ترخيص الإقامة» يكون متسجل في ملفه.", away: "شغال على ترخيص غير إقامته", residency: "إقامته على", fileNo: "رقم الملف", noFile: "رقم الملف ناقص في ترخيص الإقامة. اكتبه في الترخيص الأول.", workOn: "هيشتغل على ترخيص", chooseLicense: "اختر الترخيص", main: "رئيسي", branch: "فرعي",
    thisCompany: "الشركة دي", paidHere: (name: string) => `راتبه هيفضل ينزل في مسير «${name}».`, paidThere: (name: string, work: string) => `ملفه وراتبه هيفضلوا في «${name}». لو عايز الراتب ينزل في «${work}»، انقله الأول من ملفه (نقل لشركة أخرى) والإقامة تفضل مكانها، وبعدين اعمل الإذن.`,
    returns: "يرجع لترخيص إقامته", returnsHint: "بيفضل نشط، وترخيص الشغل وإذن العمل يرجعوا لترخيص الإقامة.", moved: "إقامته اتحولت على ترخيص الشغل", movedHint: "ترخيص الإقامة في ملفه هيتغير لترخيص الشغل.",
    cancel: "إلغاء", close: "إغلاق", save: "حفظ", confirm: "تأكيد الإنهاء", failed: "تعذر الحفظ",
    types: { OFFICE_EMPLOYEE: "موظف مكتب", DELIVERY_ADMIN: "إداري توصيل", ACCOUNTANT: "محاسب", MANDOUB: "مندوب", OFFICE_BOY: "عامل خدمات", OTHER: "عامل / أخرى" } as Record<string, string>,
  },
  en: {
    titles: { add: "New temporary work permit", renew: "Renew work permit", edit: "Edit work permit", end: "End work permit" },
    name: "Employee name", civil: "Civil ID", civilHint: "12 digits", file: "Sponsor company file number", type: "Employee type", phone: "Phone (optional)", salary: "Monthly salary (KWD)", duration: "Permit duration", start: "Start date", end: "End date", auto: "Worked out from the duration", notes: "Notes (optional)",
    payroll: "Included in the company's payroll like any employee.", months: { 1: "1 month", 3: "3 months", 6: "6 months", 12: "1 year" } as Record<number, string>,
    endDate: "End date", after: "After the permit", leaves: "Leaves work", leavesHint: "Becomes inactive and drops out of payroll. Record any unpaid salary first, and check advances and custody.", stays: "Stays as a regular employee", staysHint: "Residency moved to this company; stays active and on payroll.",
    exists: (name: string, active: boolean) => `This Civil ID is already recorded here as “${name}”${active ? "" : " (inactive)"}. ${active ? "Add the permit to that file?" : "Reactivate them and add the permit?"} The name stays; the salary becomes the one entered here.`, attach: "Yes, add to that file",
    group: "Group employee", outside: "Sponsored outside the group", find: "Search name or Civil ID", pick: "Employee", pickOne: "Choose an employee", loading: "Loading...", none: "No match. The residency license must be recorded on the employee's file.", away: "working away from residency license", residency: "Residency on", fileNo: "File no.", noFile: "The residency license has no file number. Add it to the license first.", workOn: "Works on license", chooseLicense: "Choose a license", main: "main", branch: "branch",
    thisCompany: "this company", paidHere: (name: string) => `Salary stays in the payroll of “${name}”.`, paidThere: (name: string, work: string) => `The file and salary stay with “${name}”. To pay them from “${work}”, transfer the employee first (residency stays), then issue the permit.`,
    returns: "Returns to the residency license", returnsHint: "Stays active; work and permit licenses go back to the residency license.", moved: "Residency moved to the work license", movedHint: "The residency license on the file changes to the work license.",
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
  const [group, setGroup] = useState(true); const [options, setOptions] = useState<Candidates | null>(null); const [find, setFind] = useState(""); const [person, setPerson] = useState(""); const [license, setLicense] = useState("");
  const fromGroup = mode === "add" && group;
  useEffect(() => {
    if (mode !== "add") return;
    fetch(`/api/hr/temporary-permits/candidates?companyId=${companyId}`, { cache: "no-store" }).then((r) => r.json()).then((b) => { if (!b.success) throw new Error(b.error); setOptions(b.data); }).catch((failure) => setError(failure instanceof Error ? failure.message : "")); 
  }, [mode, companyId]);
  const chosen = options?.people.find((p) => p.id === person); const query = find.trim();
  // Someone from another company is only given a permit to this one; this company's own people may go anywhere in the group.
  const workplaces = (options?.companies ?? []).filter((c) => !chosen || chosen.here || c.id === companyId); const workCompany = options?.companies.find((c) => c.licenses.some((l) => l.id === license));
  const matches = (options?.people ?? []).filter((p) => p.id === person || !query || p.nameAr.includes(query) || (p.civilId ?? "").includes(query));
  const startDate = new Date(start); const end = months && !Number.isNaN(startDate.getTime()) ? iso(permitEndDate(startDate, months)) : "";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    const values = Object.fromEntries(new FormData(event.currentTarget)); setBusy(true); setError("");
    const body = fromGroup ? { source: "GROUP", companyId: workCompany?.id ?? companyId, employeeId: person, workLicenseId: license, durationMonths: values.durationMonths, startDate: values.startDate, notes: values.notes } : mode === "add" ? { ...values, companyId, attachExisting: !!existing } : mode === "end" ? { action: "END", date: values.date, staysEmployed: values.after !== "leaves", residencyMoved: !!row?.sponsorLicense && values.after === "stays" } : { ...values, action: mode.toUpperCase() };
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
          {mode === "add" && <div className="grid grid-cols-2 gap-2 sm:col-span-2">{([[true, t.group], [false, t.outside]] as const).map(([value, name]) => <button key={name} type="button" aria-pressed={group === value} onClick={() => { setGroup(value); setError(""); setExisting(null); }} className={`min-h-11 rounded-xl border px-2 text-sm font-bold ${group === value ? "border-slate-900 bg-slate-900 text-white" : ""}`}>{name}</button>)}</div>}
          {fromGroup && <>
            <label className={`${label} sm:col-span-2`}>{t.pick}<input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder={t.find} className={field} />
              <select required aria-label={t.pick} value={person} onChange={(e) => { const next = options?.people.find((p) => p.id === e.target.value); setPerson(e.target.value); setLicense(next?.workLicenseId ?? ""); }} className={field}><option value="">{options ? t.pickOne : t.loading}</option>{matches.map((p) => <option key={p.id} value={p.id}>{p.nameAr} · {p.civilId ?? "—"} · {p.companyNameAr}{p.workLicenseId ? ` (${t.away})` : ""}</option>)}</select>
              {options && matches.length === 0 && <span className="text-xs font-normal text-muted-foreground">{t.none}</span>}</label>
            {chosen && <p className={`rounded-lg p-3 text-sm sm:col-span-2 ${chosen.residency.fileNumber ? "bg-muted/50" : "bg-amber-50 text-amber-900"}`}><b>{t.residency}:</b> {chosen.residency.nameAr} ({chosen.residency.licenseNumber}) · {chosen.residency.fileNumber ? `${t.fileNo} ${chosen.residency.fileNumber}` : t.noFile}{workCompany && <span className="mt-1 block text-xs">{chosen.companyId === workCompany.id ? t.paidHere(workCompany.nameAr) : t.paidThere(chosen.companyNameAr, workCompany.nameAr)}</span>}</p>}
            <label className={`${label} sm:col-span-2`}>{t.workOn}<select required value={license} onChange={(e) => setLicense(e.target.value)} className={field}><option value="">{t.chooseLicense}</option>{workplaces.map((c) => { const licenses = c.licenses.filter((l) => l.id !== chosen?.residency.id); return licenses.length > 0 && <optgroup key={c.id} label={c.id === companyId ? `${c.nameAr} (${t.thisCompany})` : c.nameAr}>{licenses.map((l) => <option key={l.id} value={l.id}>{l.nameAr} · {l.licenseNumber} ({l.isMain ? t.main : t.branch})</option>)}</optgroup>; })}</select></label>
          </>}
          {mode === "add" && !group && <>
            <label className={`${label} sm:col-span-2`}>{t.name}<input name="nameAr" required minLength={2} maxLength={191} autoFocus className={field} /></label>
            <label className={label}>{t.civil}<input name="civilId" required inputMode="numeric" pattern="\d{12}" maxLength={12} title={t.civilHint} placeholder={t.civilHint} dir="ltr" className={field} /></label>
            <label className={label}>{t.salary}<input name="salary" required type="number" min="0.001" step="0.001" inputMode="decimal" dir="ltr" className={field} /></label>
            <label className={label}>{t.type}<select name="type" defaultValue="OTHER" className={field}>{types.map((type) => <option key={type} value={type}>{t.types[type] ?? type}</option>)}</select></label>
            <label className={label}>{t.phone}<input name="phone" type="tel" maxLength={50} dir="ltr" className={field} /></label>
          </>}
          {mode !== "end" ? <>
            {!fromGroup && <label className={`${label} sm:col-span-2`}>{t.file}<input name="sponsorFileNumber" required maxLength={100} readOnly={!!row?.sponsorLicense} defaultValue={row?.sponsorFileNumber} className={`${field} ${row?.sponsorLicense ? "bg-muted" : ""}`} /></label>}
            <fieldset className="sm:col-span-2"><legend className="mb-1 text-sm font-bold">{t.duration}</legend>
              <div className="grid grid-cols-4 gap-2">{PERMIT_MONTHS.map((value) => <label key={value} className={choice}><input type="radio" name="durationMonths" value={value} required checked={months === value} onChange={() => setMonths(value)} className="sr-only" />{t.months[value]}</label>)}</div>
            </fieldset>
            <label className={label}>{t.start}<input name="startDate" type="date" required value={start} onChange={(e) => setStart(e.target.value)} className={field} /></label>
            <label className={label}>{t.end}<input type="date" value={end} readOnly tabIndex={-1} aria-describedby="permit-auto" className={`${field} bg-muted`} /><span id="permit-auto" className="text-xs font-normal text-muted-foreground">{t.auto}</span></label>
            <label className={`${label} sm:col-span-2`}>{t.notes}<input name="notes" maxLength={1000} defaultValue={mode === "edit" ? row?.notes ?? "" : ""} className={field} /></label>
          </> : <>
            <label className={`${label} sm:col-span-2`}>{t.endDate}<input name="date" type="date" required min={row!.startDate} max={today} defaultValue={row!.endDate < today ? row!.endDate : today} className={field} /></label>
            <fieldset className="space-y-2 sm:col-span-2"><legend className="mb-1 text-sm font-bold">{t.after}</legend>
              {(row!.sponsorLicense ? [["returns", t.returns, t.returnsHint], ...(!row!.residencyCanMove ? [] : [["stays", t.moved, t.movedHint]]), ["leaves", t.leaves, t.leavesHint]] : [["leaves", t.leaves, t.leavesHint], ["stays", t.stays, t.staysHint]]).map(([value, name, hint]) => <label key={value} className="flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-sm has-[:checked]:border-slate-900 has-[:checked]:bg-muted/50"><input type="radio" name="after" value={value} required className="mt-1 h-4 w-4" /><span><b className="block">{name}</b><span className="text-xs text-muted-foreground">{hint}</span></span></label>)}
            </fieldset>
          </>}
          {mode === "add" && !group && !existing && <p className="text-xs text-muted-foreground sm:col-span-2">{t.payroll}</p>}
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
