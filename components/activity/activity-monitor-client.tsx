"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Calendar, Camera, ChevronLeft, ChevronRight, Clock, ExternalLink, Filter, Globe, ListChecks, Loader2, Monitor,
  RefreshCw, Search, Timer, Trash2, TrendingUp, X, ZoomIn, ZoomOut,
} from "lucide-react";

interface User {
  id: string;
  nameAr: string;
  nameEn: string | null;
  email: string;
  kind?: "MANAGEMENT" | "COMPANY";
  companyName?: string | null;
}

interface ActivityLog {
  id: string;
  activityType: string;
  windowTitle: string | null;
  applicationName: string | null;
  url: string | null;
  startTime: string;
  endTime: string | null;
  durationSeconds: number | null;
  isIdle: boolean;
  deviceName: string | null;
  screenshotUrl: string | null;
}

interface Shot {
  id: string;
  screenshotUrl: string;
  startTime: string;
  applicationName: string | null;
  windowTitle: string | null;
  url: string | null;
  isIdle: boolean;
  deviceName: string | null;
}

interface Stats {
  totalLogs: number;
  totalActiveSeconds: number;
  totalIdleSeconds: number;
  totalActiveTime: string;
  totalIdleTime: string;
  productivityPercentage: number;
  topApplications: { name: string; seconds: number }[];
  topWebsites: { name: string; seconds: number }[];
  activityByHour: { hour: number; seconds: number; idleSeconds: number }[];
  byDay: { day: string; active: number; idle: number; first: string; last: string }[];
  firstActivity: string | null;
  lastActivity: string | null;
  screenshotCount: number;
  awaySeconds?: number;
  awayTime?: string;
  awayPeriods?: { start: string; end: string; seconds: number }[];
}

/** applicationName of the record covering 2h+ without use (logs and screenshots stop then). */
const AWAY_APP = "الجهاز غير مستخدم";

type Filters = { activityType: string; idle: string; app: string; site: string; q: string; hour: number | null };
const EMPTY_FILTERS: Filters = { activityType: "", idle: "", app: "", site: "", q: "", hour: null };
const SHOT_PAGE = 24;

const TYPE_LABELS: Record<string, string> = {
  WINDOW_CHANGE: "تغيير النافذة",
  WEBSITE_VISIT: "زيارة موقع",
  APPLICATION_USE: "استخدام برنامج",
  IDLE: "عدم نشاط",
  ACTIVE: "نشط",
};

/** Kuwait calendar day (YYYY-MM-DD). */
const kuwaitDay = (d = new Date()) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => kuwaitDay(new Date(new Date(`${day}T12:00:00+03:00`).getTime() + n * 86400_000));
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kuwait" });
const dateTime = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kuwait" });
const hostname = (url: string) => { try { return new URL(url).hostname; } catch { return url; } };

function formatSeconds(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours}س ${minutes}د`;
  if (minutes > 0) return `${minutes}د`;
  return `${Math.round(seconds)}ث`;
}

function Pager({ page, pages, total, onPage, label }: { page: number; pages: number; total: number; onPage: (p: number) => void; label: string }) {
  if (total === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span className="text-muted-foreground">{total.toLocaleString("en-US")} {label}</span>
      {pages > 1 && (
        <div className="flex items-center gap-1">
          <button type="button" className="rounded-lg border px-2 py-1 disabled:opacity-40" disabled={page <= 1} onClick={() => onPage(1)}>الأولى</button>
          <button type="button" className="rounded-lg border p-1 disabled:opacity-40" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="السابق"><ChevronRight size={16} /></button>
          <span className="px-2 tabular-nums">{page} / {pages}</span>
          <button type="button" className="rounded-lg border p-1 disabled:opacity-40" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="التالي"><ChevronLeft size={16} /></button>
          <button type="button" className="rounded-lg border px-2 py-1 disabled:opacity-40" disabled={page >= pages} onClick={() => onPage(pages)}>الأخيرة</button>
        </div>
      )}
    </div>
  );
}

export function ActivityMonitorClient({ users }: { users: User[] }) {
  const today = kuwaitDay();
  const [userId, setUserId] = useState("");
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [searchText, setSearchText] = useState("");
  const [tab, setTab] = useState<"logs" | "shots">("logs");

  const [stats, setStats] = useState<Stats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);

  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [logTotal, setLogTotal] = useState(0);
  const [logPage, setLogPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [logsLoading, setLogsLoading] = useState(false);

  const [shots, setShots] = useState<Shot[]>([]);
  const [shotTotal, setShotTotal] = useState(0);
  const [shotPage, setShotPage] = useState(1);
  const [shotsLoading, setShotsLoading] = useState(false);
  const [viewer, setViewer] = useState<number | null>(null);
  const [zoom, setZoom] = useState(false);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const singleDay = startDate === endDate;

  // Debounced free-text search.
  useEffect(() => { const t = setTimeout(() => setFilters((f) => ({ ...f, q: searchText })), 400); return () => clearTimeout(t); }, [searchText]);

  const query = useCallback((extra: Record<string, string> = {}) => {
    const p = new URLSearchParams({ userId });
    if (filters.hour !== null && singleDay) {
      const hh = String(filters.hour).padStart(2, "0");
      p.set("fromTime", `${startDate}T${hh}:00:00+03:00`);
      p.set("toTime", `${startDate}T${hh}:59:59.999+03:00`);
    } else {
      p.set("startDate", startDate);
      p.set("endDate", endDate);
    }
    if (filters.activityType) p.set("activityType", filters.activityType);
    if (filters.idle) p.set("idle", filters.idle);
    if (filters.app) p.set("app", filters.app);
    if (filters.site) p.set("site", filters.site);
    if (filters.q.trim()) p.set("q", filters.q.trim());
    for (const [k, v] of Object.entries(extra)) p.set(k, v);
    return p.toString();
  }, [userId, startDate, endDate, filters, singleDay]);

  const loadStats = useCallback(async () => {
    if (!userId) return;
    setStatsLoading(true);
    try {
      const r = await fetch(`/api/activity-logs/stats?${new URLSearchParams({ userId, startDate, endDate })}`);
      const b = await r.json(); if (b.success) setStats(b.data);
    } finally { setStatsLoading(false); }
  }, [userId, startDate, endDate]);

  const loadLogs = useCallback(async () => {
    if (!userId) return;
    setLogsLoading(true);
    try {
      const r = await fetch(`/api/activity-logs?${query({ page: String(logPage), pageSize: String(pageSize) })}`);
      const b = await r.json(); if (b.success) { setLogs(b.data); setLogTotal(b.total ?? b.data.length); }
    } finally { setLogsLoading(false); }
  }, [userId, query, logPage, pageSize]);

  const loadShots = useCallback(async () => {
    if (!userId) return;
    setShotsLoading(true);
    try {
      const r = await fetch(`/api/activity-logs?${query({ screenshots: "1", page: String(shotPage), pageSize: String(SHOT_PAGE) })}`);
      const b = await r.json(); if (b.success) { setShots(b.data); setShotTotal(b.total ?? b.data.length); }
    } finally { setShotsLoading(false); }
  }, [userId, query, shotPage]);

  useEffect(() => { void loadStats(); }, [loadStats]);
  useEffect(() => { if (tab === "logs") void loadLogs(); }, [loadLogs, tab]);
  useEffect(() => { if (tab === "shots") void loadShots(); }, [loadShots, tab]);
  // Any filter change starts from the first page and clears the selection.
  useEffect(() => { setLogPage(1); setShotPage(1); setSelected(new Set()); }, [userId, startDate, endDate, filters, pageSize]);
  useEffect(() => { if (!singleDay && filters.hour !== null) setFilters((f) => ({ ...f, hour: null })); }, [singleDay, filters.hour]);

  function setRange(from: string, to: string) { setStartDate(from); setEndDate(to); }
  const quickRanges: [string, string, string][] = [
    ["اليوم", today, today],
    ["امبارح", addDays(today, -1), addDays(today, -1)],
    ["آخر 7 أيام", addDays(today, -6), today],
    ["الشهر ده", `${today.slice(0, 7)}-01`, today],
  ];

  async function deleteSelected() {
    if (selected.size === 0) return;
    if (!confirm(`حذف ${selected.size} سجل؟\nهتتحذف كمان صور الشاشة المرتبطة بيهم.`)) return;
    setDeleting(true);
    try {
      const r = await fetch(`/api/activity-logs?ids=${[...selected].join(",")}`, { method: "DELETE" });
      const b = await r.json();
      if (!b.success) throw new Error(b.error);
      setSelected(new Set());
      await Promise.all([loadLogs(), loadStats()]);
    } catch (e) { alert(e instanceof Error ? e.message : "حدث خطأ أثناء الحذف"); }
    finally { setDeleting(false); }
  }

  // Screenshot viewer: keyboard arrows, Esc; moving past the edge of a page loads the next one.
  const go = useCallback((dir: 1 | -1) => {
    setViewer((i) => {
      if (i === null) return i;
      const n = i + dir;
      if (n < 0) { if (shotPage > 1) { setShotPage(shotPage - 1); return SHOT_PAGE - 1; } return i; }
      if (n >= shots.length) { if (shotPage * SHOT_PAGE < shotTotal) { setShotPage(shotPage + 1); return 0; } return i; }
      return n;
    });
  }, [shots.length, shotPage, shotTotal]);
  useEffect(() => {
    if (viewer === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setViewer(null);
      else if (e.key === "ArrowLeft") go(1);   // RTL: left = older
      else if (e.key === "ArrowRight") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [viewer, go]);
  const current = viewer !== null ? shots[Math.min(viewer, shots.length - 1)] : null;
  const filmstrip = useRef<HTMLDivElement>(null);
  useEffect(() => { filmstrip.current?.querySelector<HTMLElement>("[data-active='1']")?.scrollIntoView({ block: "nearest", inline: "center" }); }, [viewer, shots]);

  const maxHour = useMemo(() => Math.max(1, ...(stats?.activityByHour ?? []).map((h) => h.seconds + h.idleSeconds)), [stats]);
  const topAppMax = Math.max(1, ...(stats?.topApplications ?? []).map((a) => a.seconds));
  const topSiteMax = Math.max(1, ...(stats?.topWebsites ?? []).map((a) => a.seconds));
  const activeFilters = [
    filters.hour !== null && { k: "hour", label: `الساعة ${String(filters.hour).padStart(2, "0")}:00` },
    filters.app && { k: "app", label: `البرنامج: ${filters.app}` },
    filters.site && { k: "site", label: `الموقع: ${filters.site}` },
    filters.activityType && { k: "activityType", label: TYPE_LABELS[filters.activityType] ?? filters.activityType },
    filters.idle && { k: "idle", label: filters.idle === "1" ? "عدم نشاط بس" : "نشاط بس" },
    filters.q && { k: "q", label: `بحث: ${filters.q}` },
  ].filter(Boolean) as { k: keyof Filters; label: string }[];
  const logPages = Math.max(1, Math.ceil(logTotal / pageSize));
  const shotPages = Math.max(1, Math.ceil(shotTotal / SHOT_PAGE));

  return (
    <div className="space-y-5">
      {/* ── employee & period ── */}
      <div className="section-card space-y-4">
        <div className="grid gap-4 md:grid-cols-[2fr_1fr_1fr_auto]">
          <div>
            <label className="form-label">الموظف *</label>
            <select className="input-field w-full" value={userId} onChange={(e) => { setUserId(e.target.value); setFilters(EMPTY_FILTERS); setSearchText(""); }}>
              <option value="">اختر موظف</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.nameAr}</option>)}
            </select>
          </div>
          <div>
            <label className="form-label">من تاريخ</label>
            <input type="date" className="input-field w-full" value={startDate} max={endDate} onChange={(e) => setStartDate(e.target.value)} />
          </div>
          <div>
            <label className="form-label">إلى تاريخ</label>
            <input type="date" className="input-field w-full" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} />
          </div>
          <div className="flex items-end">
            <button type="button" onClick={() => { void loadStats(); void (tab === "logs" ? loadLogs() : loadShots()); }} disabled={!userId}
              className="flex h-10 items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-4 text-sm font-medium text-primary hover:bg-primary/10 disabled:opacity-50">
              <RefreshCw size={16} className={statsLoading || logsLoading || shotsLoading ? "animate-spin" : ""} /> تحديث
            </button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {quickRanges.map(([label, from, to]) => (
            <button key={label} type="button" onClick={() => setRange(from, to)}
              className={`rounded-full border px-3 py-1 text-sm ${startDate === from && endDate === to ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{label}</button>
          ))}
        </div>
      </div>

      {!userId && <div className="section-card py-10 text-center text-muted-foreground">اختر موظف لعرض نشاطه</div>}

      {userId && (
        <>
          {/* ── KPIs ── */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {[
              { icon: <Clock size={16} />, tone: "text-primary", label: "الوقت النشط", value: stats?.totalActiveTime ?? "—" },
              { icon: <Timer size={16} />, tone: "text-orange-500", label: "وقت عدم النشاط", value: stats?.totalIdleTime ?? "—" },
              { icon: <TrendingUp size={16} />, tone: "text-green-600", label: "نسبة النشاط", value: stats ? `${stats.productivityPercentage}%` : "—" },
              { icon: <Calendar size={16} />, tone: "text-indigo-600", label: singleDay ? "أول نشاط ← آخر نشاط" : "الفترة", value: stats?.firstActivity && stats.lastActivity ? (singleDay ? `${time(stats.firstActivity)} ← ${time(stats.lastActivity)}` : `${stats.byDay.length} يوم`) : "—" },
              { icon: <ListChecks size={16} />, tone: "text-blue-600", label: "السجلات", value: stats ? stats.totalLogs.toLocaleString("en-US") : "—" },
              { icon: <Camera size={16} />, tone: "text-fuchsia-600", label: "لقطات الشاشة", value: stats ? String(stats.screenshotCount) : "—" },
              ...(stats?.awaySeconds ? [{ icon: <Monitor size={16} />, tone: "text-slate-500", label: "الجهاز مش مستخدم", value: stats.awayTime ?? "" }] : []),
            ].map((k) => (
              <div key={k.label} className="section-card !p-4">
                <p className={`mb-1 flex items-center gap-1.5 text-xs font-medium ${k.tone}`}>{k.icon}{k.label}</p>
                <p className="text-xl font-bold tabular-nums" dir="ltr">{statsLoading ? "…" : k.value}</p>
              </div>
            ))}
          </div>

          {/* ── activity by hour ── */}
          {stats && (
            <div className="section-card">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">النشاط على مدار اليوم {singleDay ? "" : "(مجمّع لكل الأيام)"}</h3>
                <div className="flex items-center gap-3 text-xs"><span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />نشط</span><span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-orange-400" />عدم نشاط</span></div>
              </div>
              <div className="flex h-40 items-end gap-1" dir="ltr">
                {stats.activityByHour.map((h) => {
                  const total = h.seconds + h.idleSeconds;
                  const on = filters.hour === h.hour;
                  return (
                    <button key={h.hour} type="button" disabled={!singleDay || total === 0}
                      onClick={() => setFilters((f) => ({ ...f, hour: f.hour === h.hour ? null : h.hour }))}
                      title={`${String(h.hour).padStart(2, "0")}:00 — نشط ${formatSeconds(h.seconds)} · عدم نشاط ${formatSeconds(h.idleSeconds)}`}
                      className={`group flex h-full flex-1 flex-col justify-end rounded-t ${on ? "ring-2 ring-primary" : ""} ${singleDay && total ? "cursor-pointer hover:bg-muted/60" : "cursor-default"}`}>
                      <span className="w-full bg-orange-400" style={{ height: `${(h.idleSeconds / maxHour) * 100}%` }} />
                      <span className="w-full rounded-t-sm bg-emerald-500" style={{ height: `${(h.seconds / maxHour) * 100}%` }} />
                    </button>
                  );
                })}
              </div>
              <div className="mt-1 flex gap-1 text-[10px] text-muted-foreground" dir="ltr">
                {stats.activityByHour.map((h) => <span key={h.hour} className="flex-1 text-center">{h.hour % 2 === 0 ? h.hour : ""}</span>)}
              </div>
              {singleDay && <p className="mt-2 text-xs text-muted-foreground">اضغط على أي ساعة علشان تشوف سجلاتها ولقطاتها بس.</p>}
              {(stats.awayPeriods?.length ?? 0) > 0 && (
                <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
                  <p className="mb-1 font-medium text-slate-700">فترات الجهاز كان مفتوح ومش مستخدم (أكتر من ساعتين) — السجلات واللقطات وقفت فيها:</p>
                  <ul className="flex flex-wrap gap-2 text-xs">{stats.awayPeriods!.map((p) => <li key={p.start} className="rounded-full bg-white px-2.5 py-1" dir="ltr">{dateTime(p.start)} → {dateTime(p.end)} ({formatSeconds(p.seconds)})</li>)}</ul>
                </div>
              )}
            </div>
          )}

          {/* ── per day (range) ── */}
          {stats && !singleDay && stats.byDay.length > 0 && (
            <div className="section-card">
              <h3 className="mb-3 text-sm font-semibold">كل يوم لوحده</h3>
              <div className="overflow-x-auto">
                <table className="ar-table">
                  <thead><tr><th>اليوم</th><th>أول نشاط</th><th>آخر نشاط</th><th>نشط</th><th>عدم نشاط</th><th>النسبة</th><th /></tr></thead>
                  <tbody>{stats.byDay.map((d) => (
                    <tr key={d.day}>
                      <td dir="ltr">{d.day}</td><td dir="ltr">{time(d.first)}</td><td dir="ltr">{time(d.last)}</td>
                      <td>{formatSeconds(d.active)}</td><td>{formatSeconds(d.idle)}</td>
                      <td>{d.active + d.idle ? Math.round((d.active / (d.active + d.idle)) * 100) : 0}%</td>
                      <td><button type="button" className="text-xs text-primary underline" onClick={() => setRange(d.day, d.day)}>تفاصيل اليوم</button></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </div>
          )}

          {/* ── top apps / sites (click to filter) ── */}
          {stats && (
            <div className="grid gap-4 md:grid-cols-2">
              {([["أكثر البرامج استخداماً", <Monitor key="m" size={16} />, stats.topApplications, topAppMax, "app"], ["أكثر المواقع زيارة", <Globe key="g" size={16} />, stats.topWebsites, topSiteMax, "site"]] as const).map(([title, icon, rows, max, key]) => (
                <div key={key} className="section-card">
                  <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">{icon}{title}</h3>
                  {rows.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground">لا توجد بيانات</p> : (
                    <div className="space-y-1.5">{rows.slice(0, 8).map((row) => {
                      const on = filters[key] === row.name;
                      return (
                        <button key={row.name} type="button" onClick={() => setFilters((f) => ({ ...f, [key]: on ? "" : row.name }))}
                          className={`relative block w-full overflow-hidden rounded-lg border px-3 py-1.5 text-start text-sm ${on ? "border-primary" : "hover:border-primary/40"}`}>
                          <span className="absolute inset-y-0 start-0 bg-primary/10" style={{ width: `${(row.seconds / max) * 100}%` }} />
                          <span className="relative flex justify-between gap-2"><span className="truncate">{row.name}</span><span className="shrink-0 font-mono text-xs text-muted-foreground">{formatSeconds(row.seconds)}</span></span>
                        </button>
                      );
                    })}</div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* ── logs / screenshots ── */}
          <div className="section-card space-y-4">
            <div className="flex flex-wrap items-center gap-2 border-b pb-3">
              <button type="button" onClick={() => setTab("logs")} className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium ${tab === "logs" ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}><ListChecks size={16} />السجل التفصيلي</button>
              <button type="button" onClick={() => setTab("shots")} className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium ${tab === "shots" ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}><Camera size={16} />لقطات الشاشة {stats ? `(${stats.screenshotCount})` : ""}</button>
              <div className="ms-auto flex flex-wrap items-center gap-2">
                <div className="relative"><Search size={14} className="absolute start-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" /><input value={searchText} onChange={(e) => setSearchText(e.target.value)} placeholder="بحث في العنوان أو البرنامج أو الرابط" className="input-field h-9 w-64 ps-8 text-sm" /></div>
                <select value={filters.activityType} onChange={(e) => setFilters((f) => ({ ...f, activityType: e.target.value }))} className="input-field h-9 w-auto text-sm">
                  <option value="">كل الأنواع</option>{Object.entries(TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <select value={filters.idle} onChange={(e) => setFilters((f) => ({ ...f, idle: e.target.value }))} className="input-field h-9 w-auto text-sm">
                  <option value="">نشط وعدم نشاط</option><option value="0">النشاط بس</option><option value="1">عدم النشاط بس</option>
                </select>
              </div>
            </div>

            {activeFilters.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Filter size={14} className="text-muted-foreground" />
                {activeFilters.map((f) => (
                  <button key={f.k} type="button" onClick={() => { setFilters((x) => ({ ...x, [f.k]: f.k === "hour" ? null : "" })); if (f.k === "q") setSearchText(""); }}
                    className="flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-primary">{f.label}<X size={12} /></button>
                ))}
                <button type="button" className="text-muted-foreground underline" onClick={() => { setFilters(EMPTY_FILTERS); setSearchText(""); }}>مسح الكل</button>
              </div>
            )}

            {tab === "logs" && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Pager page={logPage} pages={logPages} total={logTotal} onPage={setLogPage} label="سجل" />
                  <div className="flex items-center gap-2">
                    {selected.size > 0 && (
                      <button type="button" onClick={deleteSelected} disabled={deleting} className="btn-danger flex items-center gap-2 text-sm">
                        {deleting ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}حذف المحدد ({selected.size})
                      </button>
                    )}
                    <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} className="input-field h-9 w-auto text-sm" aria-label="عدد السجلات في الصفحة">
                      {[25, 50, 100, 200].map((n) => <option key={n} value={n}>{n} في الصفحة</option>)}
                    </select>
                  </div>
                </div>
                {logsLoading ? (
                  <div className="flex justify-center py-12"><Loader2 className="animate-spin text-primary" size={28} /></div>
                ) : logs.length === 0 ? (
                  <p className="py-12 text-center text-sm text-muted-foreground">مفيش سجلات في الفترة أو الفلتر ده</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="ar-table">
                      <thead><tr>
                        <th className="w-10"><input type="checkbox" aria-label="تحديد الصفحة" checked={logs.every((l) => selected.has(l.id))} onChange={() => setSelected(logs.every((l) => selected.has(l.id)) ? new Set() : new Set(logs.map((l) => l.id)))} /></th>
                        <th>الوقت</th><th>النوع</th><th>البرنامج</th><th>العنوان</th><th>الموقع</th><th>المدة</th><th>اللقطة</th>
                      </tr></thead>
                      <tbody>{logs.map((log) => (
                        <tr key={log.id} className={log.applicationName === AWAY_APP ? "bg-slate-100 text-slate-600" : log.isIdle ? "bg-orange-50/40 text-muted-foreground" : ""}>
                          <td><input type="checkbox" checked={selected.has(log.id)} onChange={() => setSelected((s) => { const n = new Set(s); if (n.has(log.id)) n.delete(log.id); else n.add(log.id); return n; })} /></td>
                          <td className="whitespace-nowrap text-xs" dir="ltr">{singleDay ? time(log.startTime) : dateTime(log.startTime)}</td>
                          <td><span className={`rounded-full px-2 py-0.5 text-xs ${log.applicationName === AWAY_APP ? "bg-slate-300 text-slate-800" : log.isIdle ? "bg-orange-100 text-orange-700" : "bg-green-100 text-green-700"}`}>{log.applicationName === AWAY_APP ? "مش مستخدم" : TYPE_LABELS[log.activityType] ?? log.activityType}</span></td>
                          <td>{log.applicationName ? <button type="button" className="hover:text-primary hover:underline" onClick={() => setFilters((f) => ({ ...f, app: log.applicationName! }))}>{log.applicationName}</button> : "—"}</td>
                          <td className="max-w-sm truncate" title={log.windowTitle ?? ""}>{log.windowTitle || "—"}</td>
                          <td className="max-w-[12rem] truncate text-xs">{log.url ? <a href={log.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">{hostname(log.url)}</a> : "—"}</td>
                          <td className="whitespace-nowrap font-mono text-xs">{log.durationSeconds ? formatSeconds(log.durationSeconds) : "—"}</td>
                          <td>{log.screenshotUrl ? (
                            <button type="button" onClick={async () => {
                              // Open the viewer on this exact screenshot (the strip shows it and the ones before it).
                              const r = await fetch(`/api/activity-logs?${query({ screenshots: "1", page: "1", pageSize: String(SHOT_PAGE), toTime: log.startTime })}`);
                              const b = await r.json();
                              if (b.success) { setShots(b.data); setShotTotal(b.total); setShotPage(1); setViewer(Math.max(0, b.data.findIndex((x: Shot) => x.screenshotUrl === log.screenshotUrl))); }
                            }} className="block overflow-hidden rounded border hover:ring-2 hover:ring-primary">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={log.screenshotUrl} alt="" loading="lazy" className="h-9 w-16 object-cover" />
                            </button>
                          ) : <span className="text-xs text-muted-foreground">—</span>}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                )}
                {logPages > 1 && <Pager page={logPage} pages={logPages} total={logTotal} onPage={(p) => { setLogPage(p); window.scrollTo({ top: 0, behavior: "smooth" }); }} label="سجل" />}
              </>
            )}

            {tab === "shots" && (
              <>
                <Pager page={shotPage} pages={shotPages} total={shotTotal} onPage={setShotPage} label="لقطة" />
                {shotsLoading ? (
                  <div className="flex justify-center py-12"><Loader2 className="animate-spin text-primary" size={28} /></div>
                ) : shots.length === 0 ? (
                  <p className="py-12 text-center text-sm text-muted-foreground">مفيش لقطات شاشة في الفترة أو الفلتر ده</p>
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                    {shots.map((s, i) => (
                      <button key={s.id} type="button" onClick={() => { setZoom(false); setViewer(i); }} className="group overflow-hidden rounded-xl border bg-card text-start hover:ring-2 hover:ring-primary">
                        <div className="relative aspect-video bg-slate-900">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={s.screenshotUrl} alt="" loading="lazy" className="h-full w-full object-cover transition group-hover:scale-[1.02]" />
                          <span className="absolute bottom-1.5 end-1.5 rounded bg-black/70 px-1.5 py-0.5 text-xs text-white" dir="ltr">{singleDay ? time(s.startTime) : dateTime(s.startTime)}</span>
                          {s.isIdle && <span className="absolute start-1.5 top-1.5 rounded bg-orange-500 px-1.5 py-0.5 text-[10px] text-white">عدم نشاط</span>}
                        </div>
                        <div className="p-2">
                          <p className="truncate text-xs font-semibold">{s.applicationName || "—"}</p>
                          <p className="truncate text-[11px] text-muted-foreground">{s.windowTitle || "—"}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
                {shotPages > 1 && <Pager page={shotPage} pages={shotPages} total={shotTotal} onPage={setShotPage} label="لقطة" />}
              </>
            )}
          </div>
        </>
      )}

      {/* ── screenshot viewer ── */}
      {current && (
        <div className="fixed inset-0 z-50 flex flex-col bg-slate-950/95" role="dialog" aria-modal="true" aria-label="لقطات الشاشة" onClick={() => setViewer(null)}>
          <div className="flex items-center justify-between gap-3 px-4 py-3 text-white" onClick={(e) => e.stopPropagation()}>
            <div className="min-w-0">
              <p className="truncate font-semibold">{current.applicationName || "—"} <span className="font-normal text-white/60">· {current.windowTitle || "—"}</span></p>
              <p className="text-xs text-white/60" dir="ltr">{dateTime(current.startTime)} · {(shotPage - 1) * SHOT_PAGE + (viewer ?? 0) + 1} / {shotTotal}{current.deviceName ? ` · ${current.deviceName}` : ""}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {current.url && <a href={current.url} target="_blank" rel="noreferrer" className="rounded-lg p-2 hover:bg-white/10" title="الموقع"><Globe size={18} /></a>}
              <button type="button" onClick={() => setZoom((z) => !z)} className="rounded-lg p-2 hover:bg-white/10" title={zoom ? "ملء الشاشة" : "الحجم الحقيقي"}>{zoom ? <ZoomOut size={18} /> : <ZoomIn size={18} />}</button>
              <a href={current.screenshotUrl} target="_blank" rel="noreferrer" className="rounded-lg p-2 hover:bg-white/10" title="فتح الصورة الأصلية"><ExternalLink size={18} /></a>
              <button type="button" onClick={() => setViewer(null)} className="rounded-lg p-2 hover:bg-white/10" aria-label="إغلاق"><X size={20} /></button>
            </div>
          </div>
          <div className={`relative flex min-h-0 flex-1 justify-center ${zoom ? "items-start overflow-auto" : "items-center"} px-14`} onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={current.screenshotUrl} alt="لقطة شاشة" onClick={() => setZoom((z) => !z)}
              className={zoom ? "max-w-none cursor-zoom-out" : "max-h-full max-w-full cursor-zoom-in rounded-md object-contain"} />
            <button type="button" onClick={() => go(-1)} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-3 text-white hover:bg-white/20" aria-label="الأحدث"><ChevronRight size={26} /></button>
            <button type="button" onClick={() => go(1)} className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-3 text-white hover:bg-white/20" aria-label="الأقدم"><ChevronLeft size={26} /></button>
          </div>
          <div ref={filmstrip} className="flex gap-2 overflow-x-auto px-4 py-3" onClick={(e) => e.stopPropagation()}>
            {shots.map((s, i) => (
              <button key={s.id} type="button" data-active={i === viewer ? "1" : "0"} onClick={() => setViewer(i)}
                className={`shrink-0 overflow-hidden rounded border-2 ${i === viewer ? "border-primary" : "border-transparent opacity-60 hover:opacity-100"}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={s.screenshotUrl} alt="" loading="lazy" className="h-14 w-24 object-cover" />
                <span className="block bg-black/60 text-center text-[10px] text-white" dir="ltr">{time(s.startTime)}</span>
              </button>
            ))}
          </div>
          <p className="pb-2 text-center text-[11px] text-white/40">الأسهم ← → للتنقل · Esc للإغلاق · اضغط على الصورة للتكبير</p>
        </div>
      )}
    </div>
  );
}
