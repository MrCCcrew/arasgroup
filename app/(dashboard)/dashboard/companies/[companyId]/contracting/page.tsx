"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  Banknote, BookCheck, Building2, CheckCircle2, ClipboardList, FileSignature, FileText, FolderPlus,
  HardHat, Inbox, Landmark, Plus, Printer, Receipt, Undo2, Wallet, X,
} from "lucide-react";
import { FinanceEmpty, financePrimary, financeOutline, financeSmall } from "@/components/finance/workspace";
import { Header } from "@/components/layout/header";

type Project = { id: string; code: string; name: string; clientName: string; location?: string; managerName?: string; budget: string; status: string; startDate: string; endDate?: string };
type Balances = { claimed: string; retained: string; advance: string; payable: string; settled: string };
type Contract = { id: string; number: string; kind: "CUSTOMER" | "SUBCONTRACTOR"; partyName: string; value: string; retentionPercent: string; advanceRecoveryPercent: string; balances: Balances };
type Movement = { id: string; kind: string; status: string; date: string; reference: string; description: string; amount: string; retention: string; advanceRecovery: string; netAmount: string; contract?: { partyName: string; kind: string }; journalEntry?: { id: string; number: string; status: string; isDeleted: boolean; isReversed: boolean } };
type DailyLog = { id: string; date: string; description: string; workersCount: number; progressPercent: string };
type Upload = { id: string; originalName: string; filePath: string; fileType: string; notes: string | null; attachmentType: string; createdAt: string; uploadedBy: { nameAr: string }; recorded: boolean; document: { id: string; reference: string; kind: string; status: string } | null };
type Workflow = { contracts: number; pendingUploads: number; drafts: number; unposted: number; movements: number };
type Data = {
  projects: (Project & { _count?: { contracts: number; documents: number } })[]; project: Project | null; contracts: Contract[]; documents: Movement[]; dailyLogs: DailyLog[];
  cashAccounts: { id: string; code: string; nameAr: string }[]; permissions: Record<string, boolean>; total: number; page: number;
  submissions?: Upload[]; workflow?: Workflow; report?: { revenue: string; costs: string; margin: string };
};
type Tab = "contracts" | "uploads" | "movements" | "approval" | "site" | "report";
type Prefill = { kind: string; submissionId: string; label: string; notes: string | null };

const today = () => new Date().toLocaleDateString("en-CA");
const money = (value: string | number) => Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const num = (v: string | number | undefined) => Number(v || 0);

/* ───────────────────────── small building blocks ───────────────────────── */

function Panel({ title, icon, children, actions, tone = "default" }: { title: ReactNode; icon?: ReactNode; children: ReactNode; actions?: ReactNode; tone?: "default" | "highlight" }) {
  return <section className={`rounded-2xl border bg-card p-5 shadow-sm ${tone === "highlight" ? "border-primary/40 ring-1 ring-primary/10" : ""}`}>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <h3 className="flex items-center gap-2 text-base font-bold">{icon && <span className="rounded-lg bg-primary/10 p-1.5 text-primary">{icon}</span>}{title}</h3>
      {actions}
    </div>
    {children}
  </section>;
}

function Field({ label, required, hint, children, wide }: { label: string; required?: boolean; hint?: string; children: ReactNode; wide?: boolean }) {
  return <label className={`block ${wide ? "md:col-span-2" : ""}`}>
    <span className="form-label">{label}{required && <span className="text-red-500"> *</span>}</span>
    {children}
    {hint && <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>}
  </label>;
}

function Badge({ tone, children }: { tone: "gray" | "amber" | "green" | "blue" | "red"; children: ReactNode }) {
  const c = { gray: "bg-muted text-muted-foreground", amber: "bg-amber-100 text-amber-800", green: "bg-emerald-100 text-emerald-800", blue: "bg-blue-100 text-blue-800", red: "bg-red-100 text-red-700" }[tone];
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${c}`}>{children}</span>;
}

function Kpi({ label, value, hint, tone = "default" }: { label: string; value: string; hint?: string; tone?: "default" | "green" | "red" | "amber" }) {
  const c = { default: "text-foreground", green: "text-emerald-700", red: "text-red-700", amber: "text-amber-700" }[tone];
  return <div className="rounded-xl border bg-card p-4">
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className={`mt-1 text-lg font-bold tabular-nums ${c}`} dir="ltr">{value}</p>
    {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
  </div>;
}

/** Plain uncontrolled form: collects named fields and resets after a successful save. */
function SimpleForm({ children, submit, busy, label, onCancel }: { children: ReactNode; submit: (v: Record<string, string>) => Promise<boolean>; busy: boolean; label: string; onCancel?: () => void }) {
  return <form onSubmit={async e => {
    e.preventDefault(); const form = e.currentTarget;
    const values = Object.fromEntries([...new FormData(form).entries()].map(([k, v]) => [k, String(v)]));
    if (await submit(values)) { form.reset(); onCancel?.(); }
  }}>
    <fieldset disabled={busy} className="grid gap-4 md:grid-cols-2">
      {children}
      <div className="flex gap-2 md:col-span-2">
        <button className={financePrimary} type="submit">{busy ? "…" : label}</button>
        {onCancel && <button type="button" className={financeOutline} onClick={onCancel}>إلغاء</button>}
      </div>
    </fieldset>
  </form>;
}

/* ───────────────────────── movement form (with live preview) ───────────────────────── */

const KIND_INFO: Record<string, { title: string; desc: string; icon: ReactNode; needs: "customer-or-sub" | "cost" }> = {
  CLAIM: { title: "مستخلص أعمال", desc: "قيمة الأعمال المنفذة في الفترة (مش التراكمي). بيتخصم منه التأمين واسترداد المقدم تلقائي.", icon: <FileSignature size={18} />, needs: "customer-or-sub" },
  COST: { title: "تكلفة مباشرة مدفوعة", desc: "مواد أو عمالة أو معدات اتدفعت من الصندوق أو البنك على المشروع.", icon: <Receipt size={18} />, needs: "cost" },
  ADVANCE: { title: "دفعة مقدمة", desc: "مقدم استلمناه من العميل، أو دفعناه لمقاول باطن.", icon: <Wallet size={18} />, needs: "customer-or-sub" },
  SETTLEMENT: { title: "تحصيل / سداد مستحق", desc: "تحصيل من العميل أو سداد لمقاول باطن من صافي المستحق.", icon: <Banknote size={18} />, needs: "customer-or-sub" },
  RETENTION_RELEASE: { title: "تحصيل / صرف المحتجز", desc: "استرداد التأمين المحتجز في آخر المشروع.", icon: <Landmark size={18} />, needs: "customer-or-sub" },
};

function MovementForm({ contracts, cashAccounts, busy, prefill, onSave, onClose }: {
  contracts: Contract[]; cashAccounts: Data["cashAccounts"]; busy: boolean; prefill: Prefill | null;
  onSave: (values: Record<string, string>) => Promise<boolean>; onClose: () => void;
}) {
  const [kind, setKind] = useState(prefill?.kind ?? "");
  const [contractId, setContractId] = useState("");
  const [amount, setAmount] = useState("");
  const contract = contracts.find(c => c.id === contractId);
  const info = KIND_INFO[kind];

  // Live preview of a work certificate: retention, advance recovery and net.
  const preview = useMemo(() => {
    if (kind !== "CLAIM" || !contract || !num(amount)) return null;
    const gross = num(amount);
    const retention = +(gross * num(contract.retentionPercent) / 100).toFixed(3);
    const recovery = Math.min(+(gross * num(contract.advanceRecoveryPercent) / 100).toFixed(3), num(contract.balances.advance));
    const remaining = num(contract.value) - num(contract.balances.claimed);
    return { gross, retention, recovery, net: +(gross - retention - recovery).toFixed(3), remaining, over: gross > remaining + 0.0005 };
  }, [kind, contract, amount]);

  const limit = useMemo(() => {
    if (!contract) return null;
    if (kind === "SETTLEMENT") return { label: "صافي المستحق المتاح", value: num(contract.balances.payable) };
    if (kind === "RETENTION_RELEASE") return { label: "المحتجز المتاح", value: num(contract.balances.retained) };
    return null;
  }, [kind, contract]);

  return <div className="space-y-5">
    {prefill && <div className="flex items-start gap-3 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm">
      <FileText size={18} className="mt-0.5 text-blue-700" />
      <div><p className="font-medium text-blue-900">بتسجّل حركة من مستند الموقع: {prefill.label}</p>{prefill.notes && <p className="text-blue-800">{prefill.notes}</p>}<p className="text-xs text-blue-700">بعد الحفظ المستند هيتعلّم "اتسجّل" ويترابط بالحركة.</p></div>
    </div>}

    <div>
      <p className="form-label">١. نوع الحركة *</p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {Object.entries(KIND_INFO).map(([k, v]) => <button key={k} type="button" onClick={() => { setKind(k); setContractId(""); }}
          className={`rounded-xl border p-3 text-start transition ${kind === k ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/60"}`}>
          <span className={`mb-1.5 inline-flex rounded-lg p-1.5 ${kind === k ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"}`}>{v.icon}</span>
          <p className="text-sm font-bold">{v.title}</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{v.desc}</p>
        </button>)}
      </div>
    </div>

    {info && <SimpleForm busy={busy} label="حفظ كمسودة" onCancel={onClose} submit={v => onSave({ ...v, kind, contractId, amount, submissionId: prefill?.submissionId ?? "" })}>
      <p className="form-label md:col-span-2">٢. بيانات الحركة</p>
      {info.needs === "customer-or-sub" ? <Field label="العقد" required hint={contract ? `${contract.kind === "CUSTOMER" ? "عقد عميل" : "مقاول باطن"} · قيمة ${money(contract.value)} · مستحق ${money(contract.balances.payable)}` : undefined}>
        <select required className="input-field" value={contractId} onChange={e => setContractId(e.target.value)}>
          <option value="">اختر العقد</option>
          {(["CUSTOMER", "SUBCONTRACTOR"] as const).map(k => <optgroup key={k} label={k === "CUSTOMER" ? "عقود العملاء" : "مقاولي الباطن"}>
            {contracts.filter(c => c.kind === k).map(c => <option key={c.id} value={c.id}>{c.number} — {c.partyName}</option>)}
          </optgroup>)}
        </select>
      </Field> : <Field label="نوع التكلفة" required>
        <select name="category" required className="input-field" defaultValue="">
          <option value="">اختر</option><option value="MATERIAL">مواد</option><option value="LABOUR">عمالة</option><option value="EQUIPMENT">معدات وإيجارات</option><option value="OTHER">أخرى</option>
        </select>
      </Field>}
      <Field label="التاريخ" required><input name="date" type="date" required defaultValue={today()} className="input-field" /></Field>
      <Field label="رقم المستند / المرجع" required hint="لازم يكون مختلف عن أي حركة تانية في المشروع"><input name="reference" required maxLength={180} className="input-field" /></Field>
      <Field label="القيمة (د.ك)" required hint={limit ? `${limit.label}: ${money(limit.value)}` : kind === "CLAIM" ? "قيمة أعمال الفترة بس" : undefined}>
        <input type="number" required min="0.001" step="0.001" value={amount} onChange={e => setAmount(e.target.value)} className="input-field" dir="ltr" />
      </Field>
      {kind !== "CLAIM" && <Field label="الصرف / التحصيل من" required>
        <select name="cashAccountId" required className="input-field" defaultValue="">
          <option value="">اختر الصندوق أو البنك</option>
          {cashAccounts.map(a => <option key={a.id} value={a.id}>{a.code} — {a.nameAr}</option>)}
        </select>
      </Field>}
      <Field label="البيان" required wide><textarea name="description" required maxLength={3000} rows={3} className="input-field" defaultValue={prefill?.notes ?? ""} /></Field>
      {preview && <div className={`rounded-xl border p-4 md:col-span-2 ${preview.over ? "border-red-300 bg-red-50" : "bg-muted/40"}`}>
        <p className="mb-2 text-sm font-bold">معاينة المستخلص</p>
        <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
          <span>الإجمالي<br /><b dir="ltr">{money(preview.gross)}</b></span>
          <span>التأمين المحتجز ({contract!.retentionPercent}%)<br /><b dir="ltr">− {money(preview.retention)}</b></span>
          <span>استرداد المقدم<br /><b dir="ltr">− {money(preview.recovery)}</b></span>
          <span className="font-bold text-primary">الصافي المستحق<br /><b dir="ltr">{money(preview.net)}</b></span>
        </div>
        <p className={`mt-2 text-xs ${preview.over ? "font-bold text-red-700" : "text-muted-foreground"}`}>المتبقي من قيمة العقد قبل المستخلص: {money(preview.remaining)}{preview.over ? " — المستخلص أكبر من المتبقي ومش هيتحفظ" : ""}</p>
      </div>}
    </SimpleForm>}
  </div>;
}

/* ───────────────────────── page ───────────────────────── */

export default function ContractingPage() {
  const { companyId } = useParams<{ companyId: string }>();
  const [data, setData] = useState<Data | null>(null);
  const [projectId, setProjectId] = useState("");
  const [month, setMonth] = useState("");
  const [page, setPage] = useState(1);
  const [tab, setTab] = useState<Tab>("contracts");
  const [open, setOpen] = useState<"" | "project" | "projectEdit" | "contract" | "variation" | "movement">("");
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  const [filter, setFilter] = useState<"ALL" | "DRAFT" | "APPROVED" | "VOID">("ALL");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const endpoint = `/api/companies/${companyId}/contracting`;

  const reload = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const status = tab === "approval" ? "DRAFT" : tab === "movements" && filter !== "ALL" ? filter : "";
      const query = new URLSearchParams({ projectId, month, page: String(page), status });
      const r = await fetch(`${endpoint}?${query}`, { signal }); const body = await r.json();
      if (!r.ok || !body.success) throw new Error(body.error || "تعذر تحميل المشروعات");
      setData(body.data);
    } catch (e) { if (!signal?.aborted) setData(null); throw e; }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [endpoint, projectId, month, page, tab, filter]);
  useEffect(() => { const c = new AbortController(); setError(""); reload(c.signal).catch(e => { if (!c.signal.aborted) setError(e.message); }); return () => c.abort(); }, [reload]);

  async function save(action: string, values: Record<string, string | boolean>, done?: string) {
    setBusy(true); setError(""); setSuccess("");
    try {
      const r = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, projectId: data?.project?.id, ...values }) });
      const body = await r.json(); if (!r.ok || !body.success) throw new Error(body.error || "تعذر الحفظ");
      if (action === "project") { setProjectId(body.data.id); setPage(1); setTab("contracts"); }
      await reload();
      setSuccess(done ?? "تم الحفظ"); return true;
    } catch (e) { setError(e instanceof Error ? e.message : "تعذر الحفظ"); return false; }
    finally { setBusy(false); }
  }

  const project = data?.project ?? null;
  const active = project?.status === "ACTIVE";
  const can = data?.permissions ?? {};
  const contracts = data?.contracts ?? [];
  const wf = data?.workflow;
  const uploads = data?.submissions ?? [];
  const statusLabel: Record<string, string> = { ACTIVE: "نشط", ON_HOLD: "متوقف", COMPLETED: "مكتمل", DRAFT: "مسودة", APPROVED: "معتمد", VOID: "ملغي", POSTED: "مرحّل", PENDING_APPROVAL: "بانتظار الاعتماد", REJECTED: "مرفوض", CANCELLED: "ملغي" };

  const totals = useMemo(() => {
    const sum = (k: "CUSTOMER" | "SUBCONTRACTOR", f: (c: Contract) => number) => contracts.filter(c => c.kind === k).reduce((s, c) => s + f(c), 0);
    return {
      customerValue: sum("CUSTOMER", c => num(c.value)), customerClaimed: sum("CUSTOMER", c => num(c.balances.claimed)), customerDue: sum("CUSTOMER", c => num(c.balances.payable)),
      subDue: sum("SUBCONTRACTOR", c => num(c.balances.payable)), retained: sum("CUSTOMER", c => num(c.balances.retained)),
    };
  }, [contracts]);

  // The workflow, in the order the work is done. The first unfinished step is highlighted.
  const steps: { id: Tab; n: number; title: string; desc: string; status: string; tone: "gray" | "amber" | "green" | "blue"; done: boolean }[] = [
    { id: "contracts", n: 1, title: "العقود", desc: "عقد العميل وعقود مقاولي الباطن", status: wf?.contracts ? `${wf.contracts} عقد` : "ابدأ هنا", tone: wf?.contracts ? "green" : "amber", done: !!wf?.contracts },
    { id: "uploads", n: 2, title: "مستندات الموقع", desc: "الفواتير والإيصالات من موظف الموقع", status: wf?.pendingUploads ? `${wf.pendingUploads} محتاج تسجيل` : "مفيش جديد", tone: wf?.pendingUploads ? "amber" : "green", done: !wf?.pendingUploads },
    { id: "movements", n: 3, title: "تسجيل الحركات", desc: "مستخلص، تكلفة، دفعة… كمسودة", status: `${wf?.movements ?? 0} حركة`, tone: "blue", done: !!wf?.movements },
    { id: "approval", n: 4, title: "الاعتماد", desc: "اعتماد المسودة بيعمل القيد", status: wf?.drafts ? `${wf.drafts} مستني اعتماد` : "مفيش مسودات", tone: wf?.drafts ? "amber" : "green", done: !wf?.drafts },
    { id: "report", n: 5, title: "الترحيل والتقرير", desc: "المحاسب يرحّل القيود والتقرير يطلع", status: wf?.unposted ? `${wf.unposted} قيد مش مرحّل` : "كله مرحّل", tone: wf?.unposted ? "amber" : "green", done: !wf?.unposted },
  ];
  const nextStep = steps.find(s => !s.done)?.id;

  const docs = data?.documents ?? [];

  function recordFrom(u: Upload) {
    setPrefill({ kind: u.attachmentType === "CONTRACTING_INVOICE" ? "COST" : "SETTLEMENT", submissionId: u.id, label: u.originalName, notes: u.notes });
    setTab("movements"); setOpen("movement"); setSuccess(""); setError("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return <div className="finance-workspace">
    <Header title="مشروعات المقاولات" subtitle="من العقد للمستخلص للقيد — خطوة بخطوة" companyId={companyId} />
    <div className="page-container space-y-5">

      {/* ── project picker ── */}
      <section className="no-print flex flex-wrap items-end gap-3 rounded-2xl border bg-card p-4 shadow-sm">
        <Field label="المشروع">
          <select className="input-field min-w-72" value={projectId || project?.id || ""} onChange={e => { setProjectId(e.target.value); setPage(1); setSuccess(""); setOpen(""); setPrefill(null); }}>
            {!data?.projects.length && <option value="">لا توجد مشروعات</option>}
            {data?.projects.map(p => <option key={p.id} value={p.id}>{p.code} — {p.name} ({statusLabel[p.status]})</option>)}
          </select>
        </Field>
        <Field label="الفترة"><input type="month" className="input-field" value={month} onChange={e => { setMonth(e.target.value); setPage(1); }} /></Field>
        {month && <button className={financeOutline} onClick={() => { setMonth(""); setPage(1); }}>كل الفترات</button>}
        <div className="ms-auto flex gap-2">
          {can.CREATE && <button className={financePrimary} onClick={() => setOpen(open === "project" ? "" : "project")}><FolderPlus size={16} className="me-1" />مشروع جديد</button>}
        </div>
      </section>

      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {success && <p role="status" className="no-print flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"><CheckCircle2 size={16} />{success}</p>}

      {open === "project" && <Panel title="مشروع جديد" icon={<FolderPlus size={16} />} tone="highlight" actions={<button className={financeSmall} onClick={() => setOpen("")}><X size={14} /></button>}>
        <SimpleForm busy={busy} label="حفظ المشروع" onCancel={() => setOpen("")} submit={v => save("project", v, "اتعمل المشروع — الخطوة الجاية: أضف عقد العميل")}>
          <Field label="كود المشروع" required><input name="code" required maxLength={60} className="input-field" /></Field>
          <Field label="اسم المشروع" required><input name="name" required maxLength={180} className="input-field" /></Field>
          <Field label="العميل" required><input name="clientName" required maxLength={180} className="input-field" /></Field>
          <Field label="الموقع"><input name="location" maxLength={180} className="input-field" /></Field>
          <Field label="مدير الموقع"><input name="managerName" maxLength={180} className="input-field" /></Field>
          <Field label="ميزانية التكاليف (د.ك)" required><input name="budget" type="number" min="0" step="0.001" defaultValue="0" required className="input-field" dir="ltr" /></Field>
          <Field label="تاريخ البداية" required><input name="startDate" type="date" required defaultValue={today()} className="input-field" /></Field>
          <Field label="تاريخ النهاية المتوقع"><input name="endDate" type="date" className="input-field" /></Field>
        </SimpleForm>
      </Panel>}

      {loading && !data && <p className="py-10 text-center text-muted-foreground">جارٍ التحميل…</p>}

      {!loading && data && !project && open !== "project" && <section className="rounded-2xl border border-dashed bg-card p-10 text-center">
        <HardHat size={40} className="mx-auto mb-3 text-primary" />
        <h2 className="text-lg font-bold">ابدأ بأول مشروع</h2>
        <p className="mx-auto mt-2 max-w-xl text-sm leading-7 text-muted-foreground">الترتيب: <b>١</b> مشروع ← <b>٢</b> عقد العميل وعقود مقاولي الباطن ← <b>٣</b> موظف الموقع يرفع الفواتير ← <b>٤</b> تسجيل الحركات كمسودة ← <b>٥</b> الاعتماد بيعمل القيد ← <b>٦</b> المحاسب يرحّل والتقرير يطلع.</p>
        {can.CREATE && <button className={`${financePrimary} mt-5`} onClick={() => setOpen("project")}><FolderPlus size={16} className="me-1" />أضف مشروع</button>}
      </section>}

      {project && <>
        {/* ── project header ── */}
        <section className="rounded-2xl border bg-gradient-to-l from-primary/5 to-card p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-bold">{project.code} — {project.name}</h2>
                <Badge tone={project.status === "ACTIVE" ? "green" : project.status === "ON_HOLD" ? "amber" : "gray"}>{statusLabel[project.status]}</Badge>
              </div>
              <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                <span><Building2 size={14} className="me-1 inline" />{project.clientName}</span>
                {project.location && <span>📍 {project.location}</span>}
                {project.managerName && <span><HardHat size={14} className="me-1 inline" />{project.managerName}</span>}
                <span dir="ltr">{project.startDate.slice(0, 10)} → {project.endDate?.slice(0, 10) ?? "—"}</span>
              </p>
            </div>
            <div className="no-print flex flex-wrap gap-2">
              {can.UPDATE && <select aria-label="حالة المشروع" disabled={busy} value={project.status} className="input-field w-auto" onChange={e => save("projectStatus", { status: e.target.value }, "اتغيرت حالة المشروع")}>{["ACTIVE", "ON_HOLD", "COMPLETED"].map(s => <option key={s} value={s}>{statusLabel[s]}</option>)}</select>}
              {can.UPDATE && <button className={financeOutline} onClick={() => setOpen(open === "projectEdit" ? "" : "projectEdit")}>تعديل البيانات</button>}
            </div>
          </div>
          {!active && <p className="mt-3 rounded-lg bg-amber-50 p-2 text-sm text-amber-800">المشروع مش نشط: مينفعش تضيف عقود أو حركات أو تعتمد لحد ما ترجّعه "نشط".</p>}
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Kpi label="قيمة عقود العملاء" value={money(totals.customerValue)} />
            <Kpi label="مستخلصات العملاء" value={money(totals.customerClaimed)} hint={totals.customerValue ? `${Math.round(totals.customerClaimed / totals.customerValue * 100)}% من العقود` : undefined} />
            <Kpi label="مستحق على العملاء" value={money(totals.customerDue)} tone="green" />
            <Kpi label="مستحق لمقاولي الباطن" value={money(totals.subDue)} tone="red" />
            <Kpi label="تأمين محتجز لدى العملاء" value={money(totals.retained)} tone="amber" />
          </div>
        </section>

        {open === "projectEdit" && <Panel title="تعديل بيانات المشروع" tone="highlight" actions={<button className={financeSmall} onClick={() => setOpen("")}><X size={14} /></button>}>
          <SimpleForm key={project.id} busy={busy} label="حفظ" onCancel={() => setOpen("")} submit={v => save("projectUpdate", v)}>
            <Field label="اسم المشروع" required><input name="name" required defaultValue={project.name} className="input-field" /></Field>
            <Field label="الموقع"><input name="location" defaultValue={project.location ?? ""} className="input-field" /></Field>
            <Field label="مدير الموقع"><input name="managerName" defaultValue={project.managerName ?? ""} className="input-field" /></Field>
            <Field label="ميزانية التكاليف" required><input name="budget" type="number" min="0" step="0.001" defaultValue={project.budget} className="input-field" dir="ltr" /></Field>
          </SimpleForm>
        </Panel>}

        {/* ── workflow stepper ── */}
        <nav aria-label="خطوات العمل" className="no-print grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {steps.map(s => <button key={s.id} type="button" onClick={() => { setTab(s.id); setOpen(""); setPage(1); }}
            className={`relative rounded-2xl border p-4 text-start transition ${tab === s.id ? "border-primary bg-primary/5 ring-1 ring-primary" : "bg-card hover:bg-muted/50"}`}>
            <div className="flex items-center gap-2">
              <span className={`flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold ${s.done ? "bg-emerald-600 text-white" : nextStep === s.id ? "bg-amber-500 text-white" : "bg-muted"}`}>{s.done ? "✓" : s.n}</span>
              <span className="font-bold">{s.title}</span>
            </div>
            <p className="mt-1.5 text-xs leading-5 text-muted-foreground">{s.desc}</p>
            <div className="mt-2"><Badge tone={s.tone}>{s.status}</Badge></div>
            {nextStep === s.id && <span className="absolute -top-2 start-3 rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-bold text-white">الخطوة الجاية</span>}
          </button>)}
        </nav>
        <div className="no-print flex flex-wrap gap-2">
          <button className={tab === "site" ? financePrimary : financeOutline} onClick={() => setTab("site")}><ClipboardList size={16} className="me-1" />سجل الموقع اليومي</button>
        </div>

        {/* ── 1. contracts ── */}
        {tab === "contracts" && <Panel title="العقود" icon={<FileSignature size={16} />} actions={active && <div className="no-print flex gap-2">
          {can.CREATE && <button className={financePrimary} onClick={() => setOpen(open === "contract" ? "" : "contract")}><Plus size={16} className="me-1" />عقد جديد</button>}
          {can.UPDATE && contracts.length > 0 && <button className={financeOutline} onClick={() => setOpen(open === "variation" ? "" : "variation")}>أمر تغييري</button>}
        </div>}>
          {open === "contract" && <div className="mb-5 rounded-xl border bg-muted/30 p-4">
            <SimpleForm busy={busy} label="حفظ العقد" onCancel={() => setOpen("")} submit={v => save("contract", v, "اتحفظ العقد")}>
              <Field label="نوع العقد" required><select name="kind" required className="input-field" defaultValue="CUSTOMER"><option value="CUSTOMER">عقد عميل (إيراد)</option><option value="SUBCONTRACTOR">مقاول باطن (تكلفة)</option></select></Field>
              <Field label="رقم العقد" required><input name="number" required className="input-field" /></Field>
              <Field label="اسم الطرف" required><input name="partyName" required className="input-field" /></Field>
              <Field label="قيمة العقد (د.ك)" required><input name="value" type="number" min="0.001" step="0.001" required className="input-field" dir="ltr" /></Field>
              <Field label="نسبة التأمين المحتجز %" hint="بتتخصم من كل مستخلص"><input name="retentionPercent" type="number" min="0" max="100" step="0.01" defaultValue="0" className="input-field" dir="ltr" /></Field>
              <Field label="نسبة استرداد المقدم من كل مستخلص %"><input name="advanceRecoveryPercent" type="number" min="0" max="100" step="0.01" defaultValue="0" className="input-field" dir="ltr" /></Field>
              <Field label="نطاق الأعمال" wide><textarea name="description" rows={2} className="input-field" /></Field>
            </SimpleForm>
          </div>}
          {open === "variation" && <div className="mb-5 rounded-xl border bg-muted/30 p-4">
            <SimpleForm busy={busy} label="حفظ التعديل" onCancel={() => setOpen("")} submit={v => save("contractUpdate", v, "اتعدلت قيمة العقد")}>
              <Field label="العقد" required><select name="contractId" required className="input-field" defaultValue=""><option value="">اختر</option>{contracts.map(c => <option key={c.id} value={c.id}>{c.number} — {c.partyName}</option>)}</select></Field>
              <Field label="القيمة الإجمالية الجديدة" required><input name="value" type="number" min="0.001" step="0.001" required className="input-field" dir="ltr" /></Field>
              <Field label="السبب ومرجع الموافقة" required wide><textarea name="reason" required minLength={3} rows={2} className="input-field" /></Field>
            </SimpleForm>
          </div>}
          {contracts.length === 0 ? <FinanceEmpty title="مفيش عقود لسه" description="أول حاجة: سجّل عقد العميل، وبعدها عقود مقاولي الباطن لو موجودة." /> :
            <div className="grid gap-3 lg:grid-cols-2">{contracts.map(c => {
              const pct = num(c.value) ? Math.min(100, num(c.balances.claimed) / num(c.value) * 100) : 0;
              return <article key={c.id} className="rounded-xl border p-4">
                <div className="flex items-start justify-between gap-2">
                  <div><p className="font-bold">{c.partyName}</p><p className="text-xs text-muted-foreground">عقد {c.number} · محتجز {c.retentionPercent}% · استرداد مقدم {c.advanceRecoveryPercent}%</p></div>
                  <Badge tone={c.kind === "CUSTOMER" ? "blue" : "amber"}>{c.kind === "CUSTOMER" ? "عميل" : "مقاول باطن"}</Badge>
                </div>
                <div className="mt-3"><div className="mb-1 flex justify-between text-xs"><span>المستخلصات {money(c.balances.claimed)}</span><span>من {money(c.value)}</span></div>
                  <div className="h-2 overflow-hidden rounded-full bg-muted"><div className={`h-full ${c.kind === "CUSTOMER" ? "bg-blue-600" : "bg-amber-500"}`} style={{ width: `${pct}%` }} /></div></div>
                <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                  <div><dt className="text-muted-foreground">صافي المستحق</dt><dd className="font-bold" dir="ltr">{money(c.balances.payable)}</dd></div>
                  <div><dt className="text-muted-foreground">المحتجز</dt><dd className="font-bold" dir="ltr">{money(c.balances.retained)}</dd></div>
                  <div><dt className="text-muted-foreground">المقدم المتبقي</dt><dd className="font-bold" dir="ltr">{money(c.balances.advance)}</dd></div>
                </dl>
              </article>;
            })}</div>}
          <p className="mt-3 text-xs text-muted-foreground">الأرصدة تراكمية لكل الفترات، وبتشمل الحركات المعتمدة حتى لو قيدها لسه مش مرحّل.</p>
        </Panel>}

        {/* ── 2. site uploads ── */}
        {tab === "uploads" && <Panel title="مستندات الموقع" icon={<Inbox size={16} />} actions={<Link className={financeOutline} href={`/dashboard/companies/${companyId}/contracting/submissions`}>صفحة الرفع</Link>}>
          <p className="mb-4 text-sm text-muted-foreground">الفواتير وإيصالات الإيداع اللي رفعها موظف الموقع على المشروع ده. سجّل كل مستند كحركة، أو علّمه "اتسجّل" لو مش محتاج حركة.</p>
          {uploads.length === 0 ? <FinanceEmpty title="مفيش مستندات مرفوعة على المشروع" /> :
            <div className="divide-y rounded-xl border">{uploads.map(u => <div key={u.id} className={`flex flex-wrap items-center gap-3 p-3 ${u.recorded ? "bg-muted/30" : ""}`}>
              <span className={`rounded-lg p-2 ${u.attachmentType === "CONTRACTING_INVOICE" ? "bg-orange-100 text-orange-700" : "bg-blue-100 text-blue-700"}`}>{u.attachmentType === "CONTRACTING_INVOICE" ? <Receipt size={18} /> : <Landmark size={18} />}</span>
              <div className="min-w-0 flex-1">
                <a href={u.filePath} target="_blank" rel="noreferrer" className="font-medium text-primary underline">{u.originalName}</a>
                <p className="text-xs text-muted-foreground">{u.attachmentType === "CONTRACTING_INVOICE" ? "فاتورة" : "إيصال إيداع"} · {u.uploadedBy.nameAr} · {new Date(u.createdAt).toLocaleDateString("en-CA")}</p>
                {u.notes && <p className="text-xs">{u.notes}</p>}
              </div>
              {u.recorded ? <Badge tone="green"><CheckCircle2 size={12} />{u.document ? `اتسجّل — ${u.document.reference} (${statusLabel[u.document.status]})` : "اتسجّل"}</Badge> : <Badge tone="amber">محتاج تسجيل</Badge>}
              <div className="no-print flex gap-2">
                {!u.recorded && active && can.CREATE && <button className={financeSmall} onClick={() => recordFrom(u)}>سجّل حركة منه</button>}
                {!u.recorded && can.CREATE && <button className={financeSmall} disabled={busy} onClick={() => save("submission", { submissionId: u.id, recorded: true }, "اتعلّم المستند")}>علّمه اتسجّل</button>}
                {u.recorded && !u.document && can.CREATE && <button className={financeSmall} disabled={busy} onClick={() => save("submission", { submissionId: u.id, recorded: false }, "رجع المستند لقايمة التسجيل")}><Undo2 size={14} /></button>}
              </div>
            </div>)}</div>}
        </Panel>}

        {/* ── 3. movements / 4. approval ── */}
        {(tab === "movements" || tab === "approval") && <>
          {tab === "movements" && active && can.CREATE && (open === "movement"
            ? <Panel title="حركة جديدة" icon={<Plus size={16} />} tone="highlight" actions={<button className={financeSmall} onClick={() => { setOpen(""); setPrefill(null); }}><X size={14} /></button>}>
              {contracts.length === 0 && <p className="mb-3 rounded-lg bg-amber-50 p-2 text-sm text-amber-800">مفيش عقود لسه: تقدر تسجّل "تكلفة مباشرة" بس. المستخلصات والدفعات محتاجة عقد (الخطوة ١).</p>}
              <MovementForm key={prefill?.submissionId ?? "new"} contracts={contracts} cashAccounts={data!.cashAccounts} busy={busy} prefill={prefill}
                onClose={() => { setOpen(""); setPrefill(null); }}
                onSave={async v => { const ok = await save("document", v, "اتحفظت الحركة كمسودة — الخطوة الجاية: اعتمادها"); if (ok) setPrefill(null); return ok; }} />
            </Panel>
            : <button className={financePrimary} onClick={() => setOpen("movement")}><Plus size={16} className="me-1" />حركة جديدة</button>)}

          <Panel title={tab === "approval" ? "مسودات مستنية الاعتماد" : "الحركات"} icon={tab === "approval" ? <BookCheck size={16} /> : <FileText size={16} />}
            actions={tab === "movements" && <div className="no-print flex flex-wrap gap-1">{(["ALL", "DRAFT", "APPROVED", "VOID"] as const).map(f => <button key={f} className={filter === f ? financePrimary : financeSmall} onClick={() => { setFilter(f); setPage(1); }}>{f === "ALL" ? "الكل" : statusLabel[f]}</button>)}</div>}>
            {tab === "approval" && <p className="mb-4 text-sm text-muted-foreground">"اعتماد" بيعمل قيد مسودة في المحاسبة ويدخل الحركة في أرصدة العقد. بعدها المحاسب يراجع القيد ويرحّله. الحركة المعتمدة مش بتتعدّل؛ لو فيها غلط بيتعكس قيدها.</p>}
            {docs.length === 0 ? <FinanceEmpty title={tab === "approval" ? "مفيش مسودات" : "مفيش حركات"} description={tab === "approval" ? "كل الحركات معتمدة." : month ? "جرّب \"كل الفترات\"." : undefined} /> :
              <div className="overflow-x-auto"><table className="ar-table"><thead><tr>{["التاريخ / المرجع", "الحركة", "الإجمالي", "المحتجز", "استرداد المقدم", "الصافي", "الحالة / القيد", ""].map(x => <th key={x}>{x}</th>)}</tr></thead>
                <tbody>{docs.map(d => <tr key={d.id}>
                  <td><span dir="ltr">{d.date.slice(0, 10)}</span><p className="text-xs text-muted-foreground">{d.reference}</p></td>
                  <td><p className="font-medium">{KIND_INFO[d.kind]?.title ?? d.kind}{d.contract && <span className="text-muted-foreground"> — {d.contract.partyName}</span>}</p><p className="max-w-xs truncate text-xs text-muted-foreground" title={d.description}>{d.description}</p></td>
                  {[d.amount, d.retention, d.advanceRecovery, d.netAmount].map((v, i) => <td key={i} dir="ltr" className={i === 3 ? "font-bold" : ""}>{money(v)}</td>)}
                  <td><Badge tone={d.status === "APPROVED" ? "blue" : d.status === "VOID" ? "red" : "amber"}>{statusLabel[d.status]}</Badge>
                    {d.journalEntry && <p className="mt-1 text-xs"><Link className="text-primary underline" href={`/dashboard/companies/${companyId}/accounting/journal-entries/${d.journalEntry.id}`}>{d.journalEntry.number}</Link> · {d.journalEntry.isDeleted || d.journalEntry.isReversed ? "معكوس" : statusLabel[d.journalEntry.status]}</p>}</td>
                  <td className="no-print"><div className="flex flex-wrap gap-1.5">
                    {d.status === "DRAFT" && active && can.APPROVE && <button disabled={busy} className={financeSmall} onClick={() => save("approve", { documentId: d.id }, "اتعتمدت الحركة واتعمل القيد — المحاسب يرحّله")}><BookCheck size={14} className="me-1" />اعتماد</button>}
                    {d.status === "DRAFT" && can.DELETE && <button disabled={busy} className="rounded-lg px-2 text-sm text-red-600 hover:bg-red-50" onClick={() => { if (confirm("إلغاء المسودة دي؟")) save("void", { documentId: d.id }, "اتلغت المسودة"); }}>إلغاء</button>}
                    <Link title="طباعة" className={financeSmall} target="_blank" href={`/dashboard/companies/${companyId}/contracting/documents/${d.id}/print`}><Printer size={14} /></Link>
                  </div></td>
                </tr>)}</tbody></table></div>}
            {tab === "approval" && !can.APPROVE && (wf?.drafts ?? 0) > 0 && <p className="mt-3 text-sm text-amber-700">الاعتماد محتاج صلاحية "اعتماد" في المحاسبة.</p>}
            {(data?.total ?? 0) > 30 && <div className="no-print mt-4 flex items-center justify-center gap-3">
              <button className={financeOutline} disabled={page <= 1 || loading} onClick={() => setPage(Math.max(1, (data?.page ?? page) - 1))}>السابق</button>
              <span>{data?.page} / {Math.max(1, Math.ceil((data?.total ?? 0) / 30))}</span>
              <button className={financeOutline} disabled={(data?.page ?? page) * 30 >= (data?.total ?? 0) || loading} onClick={() => setPage((data?.page ?? page) + 1)}>التالي</button>
            </div>}
          </Panel>
        </>}

        {/* ── site daily log ── */}
        {tab === "site" && <Panel title="سجل الموقع اليومي" icon={<ClipboardList size={16} />}>
          {active && can.CREATE && <div className="mb-5 rounded-xl border bg-muted/30 p-4"><SimpleForm busy={busy} label="تسجيل" submit={v => save("dailyLog", v, "اتسجّل يوم الموقع")}>
            <Field label="التاريخ" required><input name="date" type="date" required defaultValue={today()} className="input-field" /></Field>
            <Field label="عدد العمال" required><input name="workersCount" type="number" min="0" step="1" defaultValue="0" required className="input-field" dir="ltr" /></Field>
            <Field label="نسبة الإنجاز الإجمالية %" required hint="للمتابعة بس — مش بتسجّل إيراد"><input name="progressPercent" type="number" min="0" max="100" step="0.01" defaultValue="0" required className="input-field" dir="ltr" /></Field>
            <Field label="الأعمال المنفذة والملاحظات والمعوقات" required wide><textarea name="description" required rows={3} className="input-field" /></Field>
          </SimpleForm></div>}
          {data?.dailyLogs.length ? <ol className="space-y-3">{data.dailyLogs.map(l => <li key={l.id} className="rounded-xl border p-3">
            <div className="flex flex-wrap items-center gap-2 text-sm"><b dir="ltr">{l.date.slice(0, 10)}</b><Badge tone="blue">{l.progressPercent}%</Badge><Badge tone="gray">{l.workersCount} عامل</Badge></div>
            <p className="mt-1 whitespace-pre-wrap text-sm">{l.description}</p>
          </li>)}</ol> : <FinanceEmpty title="مفيش تسجيلات" />}
        </Panel>}

        {/* ── 5. posting & report ── */}
        {tab === "report" && <Panel title={`تقرير المشروع — ${month || "كل الفترات"}`} icon={<Landmark size={16} />} actions={<div className="no-print flex gap-2">
          <Link className={financePrimary} href={`/dashboard/companies/${companyId}/accounting/journal-entries`}>مراجعة القيود وترحيلها</Link>
          <button className={financeOutline} onClick={() => window.print()}><Printer size={16} className="me-1" />طباعة</button>
        </div>}>
          {(wf?.unposted ?? 0) > 0 && <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">فيه {wf!.unposted} قيد معتمد ومش مرحّل لسه — مش داخلين في الأرقام دي لحد ما المحاسب يرحّلهم.</p>}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi label="ميزانية التكاليف" value={money(project.budget)} />
            <Kpi label="الإيراد المرحّل" value={money(data?.report?.revenue ?? 0)} tone="green" />
            <Kpi label="التكاليف المرحّلة" value={money(data?.report?.costs ?? 0)} tone="red" hint={num(project.budget) ? `${Math.round(num(data?.report?.costs) / num(project.budget) * 100)}% من الميزانية` : undefined} />
            <Kpi label="النتيجة" value={money(data?.report?.margin ?? 0)} tone={num(data?.report?.margin) >= 0 ? "green" : "red"} />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">الأرقام من القيود المرحّلة بس. نسبة الإنجاز في سجل الموقع مش بتسجّل إيراد.</p>
        </Panel>}
      </>}
    </div>
  </div>;
}
