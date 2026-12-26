"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { Plus } from "lucide-react";
import { Header } from "@/components/layout/header";
import { useLocale } from "@/components/providers/locale-provider";
import { PermitDialog, type PermitRow, type PermitTask } from "@/components/hr/temporary-permit-dialog";

const copy = {
  ar: {
    title: "أذون العمل المؤقتة", subtitle: "اللي شغالين هنا وإقامتهم على ترخيص تاني، وموظفينا اللي شغالين في شركة تانية", from: "الإقامة:", to: "الشغل:", paidBy: (name: string) => `راتبه في مسير ${name}`, worksIn: (name: string) => `شغال في ${name}`, add: "إذن عمل مؤقت جديد", search: "بحث بالاسم أو الرقم المدني أو رقم الملف",
    all: "الكل", working: "شغالين دلوقتي", soon: "قربت تنتهي", over: "انتهت ولسه شغالين", ended: "اتقفلت", empty: "لا توجد أذون عمل مؤقتة", loading: "جاري التحميل...", failed: "تعذر التحميل",
    name: "الاسم", civil: "الرقم المدني", file: "رقم ملف الشركة", duration: "المدة", start: "البداية", end: "النهاية", salary: "الراتب", status: "الحالة", renew: "تجديد", edit: "تعديل", finish: "إنهاء", earlier: "أذون سابقة", days: (n: number) => `فاضل ${n} يوم`,
    months: { 1: "شهر", 3: "3 شهور", 6: "6 شهور", 12: "سنة" } as Record<number, string>, statuses: { ACTIVE: "ساري", UPCOMING: "لسه ما بدأش", EXPIRING: "قرب ينتهي", EXPIRED: "انتهى", ENDED: "مقفول" },
  },
  en: {
    title: "Temporary Work Permits", subtitle: "People working here on another residency license, and our own people working elsewhere", from: "Residency:", to: "Works on:", paidBy: (name: string) => `Paid by ${name}`, worksIn: (name: string) => `Working at ${name}`, add: "New temporary permit", search: "Search name, Civil ID or file number",
    all: "All", working: "Working now", soon: "Expiring soon", over: "Expired, still working", ended: "Closed", empty: "No temporary work permits", loading: "Loading...", failed: "Unable to load",
    name: "Name", civil: "Civil ID", file: "Sponsor file no.", duration: "Duration", start: "Start", end: "End", salary: "Salary", status: "Status", renew: "Renew", edit: "Edit", finish: "End", earlier: "Earlier permits", days: (n: number) => `${n} days left`,
    months: { 1: "1 month", 3: "3 months", 6: "6 months", 12: "1 year" } as Record<number, string>, statuses: { ACTIVE: "Active", UPCOMING: "Not started", EXPIRING: "Expiring soon", EXPIRED: "Expired", ENDED: "Closed" },
  },
};
const statusColor = { ACTIVE: "bg-emerald-100 text-emerald-800", UPCOMING: "bg-blue-100 text-blue-800", EXPIRING: "bg-amber-100 text-amber-900", EXPIRED: "bg-red-100 text-red-800", ENDED: "bg-slate-100 text-slate-600" };
type Filter = "working" | "soon" | "over" | "ended" | "all";

export default function TemporaryPermitsPage() {
  const { companyId } = useParams<{ companyId: string }>(); const { locale } = useLocale(); const t = copy[locale];
  const [rows, setRows] = useState<PermitRow[]>([]); const [types, setTypes] = useState<string[]>([]); const [can, setCan] = useState({ add: false, edit: false });
  const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [search, setSearch] = useState(""); const [filter, setFilter] = useState<Filter>("working"); const [task, setTask] = useState<PermitTask | null>(null);

  const load = useCallback(async () => {
    try {
      const body = await (await fetch(`/api/hr/temporary-permits?companyId=${companyId}`, { cache: "no-store" })).json();
      if (!body.success) throw new Error(body.error);
      setRows(body.data); setTypes(body.types); setCan(body.can); setError("");
    } catch (failure) { setError(failure instanceof Error && failure.message ? failure.message : t.failed); }
    setLoading(false);
  }, [companyId, t.failed]);
  useEffect(() => { void load(); }, [load]);

  const inFilter = (row: PermitRow, value: Filter) => value === "all" || (value === "ended" ? row.status === "ENDED" : value === "soon" ? row.status === "EXPIRING" : value === "over" ? row.status === "EXPIRED" : row.status !== "ENDED");
  const shown = useMemo(() => { const q = search.trim(); return rows.filter((row) => inFilter(row, filter) && (!q || [row.nameAr, row.civilId ?? "", row.sponsorFileNumber].some((v) => v.includes(q)))); }, [rows, filter, search]);

  return (
    <div>
      <Header companyId={companyId} title={t.title} subtitle={t.subtitle} actions={can.add ? <button type="button" onClick={() => setTask({ mode: "add" })} className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground hover:bg-primary/90"><Plus size={16} />{t.add}</button> : undefined} />
      <div className="page-container space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {(["working", "soon", "over", "ended", "all"] as const).map((value) => (
            <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)} className={`rounded-full border px-3 py-1.5 text-sm font-medium ${filter === value ? "bg-primary text-primary-foreground" : value === "over" && rows.some((row) => row.status === "EXPIRED") ? "border-red-300 text-red-700 hover:bg-red-50" : "hover:bg-muted"}`}>{t[value]} ({rows.filter((row) => inFilter(row, value)).length})</button>
          ))}
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t.search} aria-label={t.search} className="input-field w-full sm:ms-auto sm:w-80" />
        </div>
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="ar-table w-full">
            <thead><tr><th>{t.name}</th><th>{t.civil}</th><th>{t.file}</th><th>{t.duration}</th><th>{t.start}</th><th>{t.end}</th><th>{t.salary}</th><th>{t.status}</th><th></th></tr></thead>
            <tbody>
              {shown.length === 0 && !error && <tr><td colSpan={9} className="py-10 text-center text-muted-foreground">{loading ? t.loading : t.empty}</td></tr>}
              {shown.map((row) => (
                <tr key={row.id}>
                  <td><Link href={`/dashboard/companies/${row.payroll?.companyId ?? companyId}/hr/employees/${row.employeeId}`} className="font-medium text-primary hover:underline">{row.nameAr}</Link>
                    {row.earlier.length > 0 && <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">{t.earlier} ({row.earlier.length})</summary>{row.earlier.map((old) => <p key={old.id} className="number">{old.startDate} ← {old.endDate} · {t.months[old.durationMonths]} · {old.sponsorFileNumber}</p>)}</details>}
                    {row.worksIn && <p className="text-xs font-bold text-violet-800">{t.worksIn(row.worksIn)}</p>}
                    {row.payroll && <p className="text-xs text-muted-foreground">{t.paidBy(row.payroll.nameAr)}</p>}
                    {row.notes && <p className="text-xs text-muted-foreground">{row.notes}</p>}</td>
                  <td className="number" dir="ltr">{row.civilId ?? "—"}</td><td><span className="number">{row.sponsorFileNumber}</span>{row.sponsorLicense && <p className="text-xs text-muted-foreground">{t.from} {row.sponsorLicense.commercialNameAr}<br />{t.to} {row.workLicense?.commercialNameAr} ({row.workLicense?.licenseNumber})</p>}</td><td>{t.months[row.durationMonths] ?? row.durationMonths}</td>
                  <td className="number whitespace-nowrap">{row.startDate}</td><td className="number whitespace-nowrap">{row.endDate}</td><td className="number">{row.salary.toFixed(3)}</td>
                  <td><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${statusColor[row.status]}`}>{t.statuses[row.status]}{row.status === "ENDED" && row.endedAt ? ` ${row.endedAt}` : ""}</span>{(row.status === "ACTIVE" || row.status === "EXPIRING") && <p className="mt-1 whitespace-nowrap text-xs text-muted-foreground">{t.days(row.daysLeft)}</p>}</td>
                  <td>{can.edit && row.status !== "ENDED" && <div className="flex gap-1">{(["renew", "edit", "end"] as const).map((mode) => <button key={mode} type="button" onClick={() => setTask({ mode, row })} className={`whitespace-nowrap rounded-lg border px-2 py-1 text-xs ${mode === "end" ? "border-red-200 text-red-700 hover:bg-red-50" : "hover:bg-muted"}`}>{mode === "renew" ? t.renew : mode === "edit" ? t.edit : t.finish}</button>)}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {task && <PermitDialog key={`${task.mode}-${task.mode === "add" ? "" : task.row.id}`} task={task} companyId={companyId} types={types} locale={locale} onClose={() => setTask(null)} onDone={() => { setTask(null); void load(); }} />}
    </div>
  );
}
