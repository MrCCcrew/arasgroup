"use client";
import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Printer } from "lucide-react";
import { Header } from "@/components/layout/header";

/**
 * Supplier statements for credit purchases: all suppliers (balances) or one supplier
 * (opening balance, invoices and settlements in date order with a running balance, closing balance),
 * filtered by date. Printable.
 */
type Settlement = { id: string; date: string; amount: number; paymentMethod: string; fileUrl?: string | null; notes?: string | null };
type Invoice = { id: string; invoiceNumber: string; supplierName?: string | null; date: string; amount: number; outstandingAmount: number; isOpeningInventoryInvoice: boolean; fileUrl?: string | null; settlements: Settlement[] };
type Row = { date: string; kind: "INVOICE" | "PAYMENT"; ref: string; description: string; debit: number; credit: number; fileUrl?: string | null };

const NO_NAME = "بدون اسم مورد";
const money = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const methodAr: Record<string, string> = { CASH: "نقدي", KNET: "كي نت", LINK: "لينك", BANK: "تحويل بنكي", CREDIT: "آجل" };
const supplierOf = (i: Invoice) => (i.supplierName ?? "").trim() || NO_NAME;
const day = (d: string) => d.slice(0, 10);

/** All movements of the given invoices: an invoice is owed to the supplier (credit), a settlement pays it (debit). */
function movements(invoices: Invoice[]): Row[] {
  const rows: Row[] = [];
  for (const i of invoices) {
    rows.push({ date: day(i.date), kind: "INVOICE", ref: i.invoiceNumber, description: i.isOpeningInventoryInvoice ? "فاتورة آجل قديمة (أول المدة)" : "فاتورة شراء آجل", debit: 0, credit: i.amount, fileUrl: i.fileUrl });
    for (const s of i.settlements) rows.push({ date: day(s.date), kind: "PAYMENT", ref: i.invoiceNumber, description: `سداد ${methodAr[s.paymentMethod] ?? s.paymentMethod}`, debit: s.amount, credit: 0, fileUrl: s.fileUrl });
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date) || (a.kind === "INVOICE" ? -1 : 1));
}

export default function SupplierStatementsPage() {
  const { companyId } = useParams<{ companyId: string }>();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [companyName, setCompanyName] = useState("");
  const [error, setError] = useState("");
  const [supplier, setSupplier] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  useEffect(() => {
    fetch(`/api/companies/${companyId}/grocery/payables`, { cache: "no-store" }).then((r) => r.json()).then((b) => { if (b.success) setInvoices(b.data); else setError(b.error || "تعذر التحميل"); }).catch(() => setError("تعذر التحميل"));
    fetch(`/api/companies/${companyId}`, { cache: "no-store" }).then((r) => r.json()).then((b) => setCompanyName(b.data?.nameAr ?? "")).catch(() => {});
  }, [companyId]);

  const suppliers = useMemo(() => [...new Set(invoices.map(supplierOf))].sort((a, b) => a.localeCompare(b, "ar")), [invoices]);
  const inRange = (d: string) => (!from || d >= from) && (!to || d <= to);
  const before = (d: string) => !!from && d < from;

  const summary = useMemo(() => suppliers.map((name) => {
    const rows = movements(invoices.filter((i) => supplierOf(i) === name));
    const opening = rows.filter((r) => before(r.date)).reduce((a, r) => a + r.credit - r.debit, 0);
    const period = rows.filter((r) => inRange(r.date));
    const purchases = period.reduce((a, r) => a + r.credit, 0);
    const paid = period.reduce((a, r) => a + r.debit, 0);
    return { name, opening, purchases, paid, closing: opening + purchases - paid, count: period.filter((r) => r.kind === "INVOICE").length };
  }).filter((s) => s.count > 0 || Math.abs(s.opening) > 0.0005 || s.paid > 0), [suppliers, invoices, from, to]); // eslint-disable-line react-hooks/exhaustive-deps

  const statement = useMemo(() => {
    if (!supplier) return null;
    const rows = movements(invoices.filter((i) => supplierOf(i) === supplier));
    const opening = rows.filter((r) => before(r.date)).reduce((a, r) => a + r.credit - r.debit, 0);
    let balance = opening;
    const lines = rows.filter((r) => inRange(r.date)).map((r) => { balance += r.credit - r.debit; return { ...r, balance }; });
    return { opening, lines, purchases: lines.reduce((a, r) => a + r.credit, 0), paid: lines.reduce((a, r) => a + r.debit, 0), closing: balance };
  }, [supplier, invoices, from, to]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = summary.reduce((a, s) => ({ opening: a.opening + s.opening, purchases: a.purchases + s.purchases, paid: a.paid + s.paid, closing: a.closing + s.closing }), { opening: 0, purchases: 0, paid: 0, closing: 0 });
  const period = from || to ? `من ${from || "البداية"} إلى ${to || "اليوم"}` : "كل الفترات";

  return (
    <div className="finance-workspace">
      <Header companyId={companyId} title="كشف حساب الموردين" subtitle="فواتير الشراء الآجل والسداد والرصيد لكل مورد" />
      <main className="page-container max-w-6xl space-y-4" dir="rtl">
        <section className="section-card no-print grid gap-3 md:grid-cols-4">
          <label className="flex flex-col gap-1 text-sm font-bold">المورد
            <select className="input-field" value={supplier} onChange={(e) => setSupplier(e.target.value)}>
              <option value="">كل الموردين (ملخص)</option>
              {suppliers.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm font-bold">من تاريخ<input type="date" className="input-field" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="flex flex-col gap-1 text-sm font-bold">إلى تاريخ<input type="date" className="input-field" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <div className="flex items-end gap-2">
            <button type="button" onClick={() => window.print()} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white"><Printer size={16} />طباعة</button>
            <Link href={`/dashboard/companies/${companyId}/grocery/payables`} className="inline-flex min-h-10 items-center rounded-xl border px-4 text-sm">الفواتير الآجلة</Link>
          </div>
        </section>
        {error && <p className="section-card text-red-700">{error}</p>}

        <section className="section-card finance-document space-y-3">
          <header className="flex flex-wrap items-end justify-between gap-2 border-b pb-2">
            <div><h2 className="text-lg font-extrabold">{supplier ? `كشف حساب المورد: ${supplier}` : "كشف حساب الموردين — ملخص"}</h2><p className="text-sm text-muted-foreground">{companyName} · {period}</p></div>
            <p className="text-xs text-muted-foreground">تاريخ الطباعة: {new Date().toISOString().slice(0, 10)}</p>
          </header>

          {!supplier && (
            <div className="overflow-x-auto">
              <table className="ar-table w-full text-sm">
                <thead><tr><th>المورد</th><th>رصيد أول الفترة</th><th className="text-blue-800">المشتريات الآجلة</th><th className="text-emerald-800">المسدد</th><th className="text-red-800">الرصيد المستحق</th><th>عدد الفواتير</th></tr></thead>
                <tbody>
                  {summary.map((s) => (
                    <tr key={s.name}>
                      <td><button type="button" className="font-bold text-primary underline" onClick={() => setSupplier(s.name)}>{s.name}</button></td>
                      <td dir="ltr">{money(s.opening)}</td>
                      <td dir="ltr" className="text-blue-800">{money(s.purchases)}</td>
                      <td dir="ltr" className="text-emerald-800">{money(s.paid)}</td>
                      <td dir="ltr" className={s.closing > 0.0005 ? "font-bold text-red-800" : "text-slate-500"}>{money(s.closing)}</td>
                      <td>{s.count}</td>
                    </tr>
                  ))}
                  {!summary.length && <tr><td colSpan={6} className="text-center text-muted-foreground">لا توجد حركات في هذه الفترة</td></tr>}
                </tbody>
                {summary.length > 0 && <tfoot><tr className="font-extrabold"><td>الإجمالي</td><td dir="ltr">{money(total.opening)}</td><td dir="ltr" className="text-blue-800">{money(total.purchases)}</td><td dir="ltr" className="text-emerald-800">{money(total.paid)}</td><td dir="ltr" className="text-red-800">{money(total.closing)}</td><td /></tr></tfoot>}
              </table>
            </div>
          )}

          {statement && (
            <>
              <div className="grid grid-cols-2 gap-2 text-center text-sm md:grid-cols-4">
                <div className="rounded-lg bg-slate-50 p-2"><p className="text-xs">رصيد أول الفترة</p><b dir="ltr">{money(statement.opening)}</b></div>
                <div className="rounded-lg bg-blue-50 p-2 text-blue-800"><p className="text-xs">مشتريات آجلة</p><b dir="ltr">{money(statement.purchases)}</b></div>
                <div className="rounded-lg bg-emerald-50 p-2 text-emerald-800"><p className="text-xs">المسدد</p><b dir="ltr">{money(statement.paid)}</b></div>
                <div className="rounded-lg bg-red-50 p-2 text-red-800"><p className="text-xs">الرصيد المستحق</p><b dir="ltr">{money(statement.closing)}</b></div>
              </div>
              <div className="overflow-x-auto">
                <table className="ar-table w-full text-sm">
                  <thead><tr><th>التاريخ</th><th>البيان</th><th>رقم الفاتورة</th><th className="text-emerald-800">مدين (سداد)</th><th className="text-blue-800">دائن (فاتورة)</th><th className="text-red-800">الرصيد</th><th className="no-print">مستند</th></tr></thead>
                  <tbody>
                    <tr className="bg-slate-50"><td colSpan={5} className="font-bold">رصيد أول الفترة</td><td dir="ltr" className="font-bold">{money(statement.opening)}</td><td className="no-print" /></tr>
                    {statement.lines.map((r, i) => (
                      <tr key={i}>
                        <td>{r.date}</td><td>{r.description}</td><td>{r.ref}</td>
                        <td dir="ltr" className="text-emerald-800">{r.debit ? money(r.debit) : ""}</td>
                        <td dir="ltr" className="text-blue-800">{r.credit ? money(r.credit) : ""}</td>
                        <td dir="ltr" className={r.balance > 0.0005 ? "font-bold text-red-800" : "text-slate-500"}>{money(r.balance)}</td>
                        <td className="no-print">{r.fileUrl && <a href={r.fileUrl} target="_blank" rel="noreferrer" className="text-primary underline">{r.kind === "INVOICE" ? "الفاتورة" : "الإيصال"}</a>}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr className="font-extrabold"><td colSpan={3}>الإجمالي / الرصيد الختامي</td><td dir="ltr" className="text-emerald-800">{money(statement.paid)}</td><td dir="ltr" className="text-blue-800">{money(statement.purchases)}</td><td dir="ltr" className="text-red-800">{money(statement.closing)}</td><td className="no-print" /></tr></tfoot>
                </table>
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
