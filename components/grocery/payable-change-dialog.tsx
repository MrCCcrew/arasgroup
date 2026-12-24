"use client";

import { FormEvent, useState } from "react";
import type { Invoice, Settlement } from "@/components/grocery/payables-panel";

/** What is being changed: the invoice itself, or one of its settlements when `settlement` is set. */
export type PayableChange = { mode: "edit" | "delete"; invoice: Invoice; settlement?: Settlement };

const copy = {
  ar: {
    editInvoice: "تعديل فاتورة الآجل", editSettlement: "تعديل السداد", deleteInvoice: "حذف فاتورة الآجل", deleteSettlement: "حذف السداد",
    supplier: "اسم المورد", number: "رقم الفاتورة", amount: "القيمة", date: "التاريخ", note: "ملاحظات", method: "طريقة السداد",
    file: "استبدال المستند (اختياري)", keep: "لو ما اخترتش ملف، المستند الحالي هيفضل زي ما هو.",
    paid: (v: string) => `المسدد على الفاتورة ${v}، فالقيمة لازم ما تقلش عنه.`, max: (v: string) => `أقصى مبلغ للسداد ${v}`,
    invoiceWarning: "الفاتورة هتتشال من القائمة ومن كشف حساب المورد، وقيدها المحاسبي هيتعمل له قيد عكسي.",
    settlementWarning: "المبلغ هيرجع يتضاف على المتبقي من الفاتورة، والقيد المحاسبي هيتعمل له قيد عكسي.",
    hasSettlements: "الفاتورة دي عليها سداد. احذف السداد الأول، وبعدين احذف الفاتورة.",
    cancel: "إلغاء", close: "إغلاق", save: "حفظ التعديل", confirm: "تأكيد الحذف", failed: "تعذر حفظ التغيير",
  },
  en: {
    editInvoice: "Edit credit invoice", editSettlement: "Edit settlement", deleteInvoice: "Delete credit invoice", deleteSettlement: "Delete settlement",
    supplier: "Supplier", number: "Invoice number", amount: "Amount", date: "Date", note: "Notes", method: "Paid by",
    file: "Replace document (optional)", keep: "The current document stays if you don't choose a file.",
    paid: (v: string) => `${v} is already paid on this invoice; the amount can't be lower.`, max: (v: string) => `Settlement can be up to ${v}`,
    invoiceWarning: "The invoice is removed from the list and the supplier statement, and its journal entry is reversed.",
    settlementWarning: "The amount goes back to the invoice's outstanding balance, and the journal entry is reversed.",
    hasSettlements: "This invoice has settlements. Delete them first, then delete the invoice.",
    cancel: "Cancel", close: "Close", save: "Save changes", confirm: "Confirm delete", failed: "Unable to save the change",
  },
};
const methodNames = { ar: { CASH: "نقدي", KNET: "كي نت", LINK: "لينك", BANK: "بنك" }, en: { CASH: "Cash", KNET: "KNET", LINK: "Link", BANK: "Bank" } };

export function PayableChangeDialog({ change, endpoint, locale, onClose, onDone }: { change: PayableChange; endpoint: string; locale: "ar" | "en"; onClose: () => void; onDone: () => void }) {
  const { mode, invoice, settlement } = change;
  const t = copy[locale]; const kind = settlement ? "SETTLEMENT" : "INVOICE"; const record = settlement ?? invoice;
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [fileName, setFileName] = useState("");
  const paid = invoice.settlements.reduce((sum, s) => sum + s.amount, 0);
  const maxSettlement = settlement ? settlement.amount + invoice.outstandingAmount : undefined;
  const blocked = mode === "delete" && !settlement && invoice.settlements.length > 0;
  const title = mode === "edit" ? (settlement ? t.editSettlement : t.editInvoice) : settlement ? t.deleteSettlement : t.deleteInvoice;
  // BANK exists on older settlements only; keep it selectable there so saving doesn't change it.
  const methods = (["CASH", "KNET", "LINK", "BANK"] as const).filter((m) => m !== "BANK" || settlement?.paymentMethod === "BANK");

  async function send(init: RequestInit) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(endpoint, init); const body = await response.json().catch(() => null);
      if (!response.ok || !body?.success) throw new Error(body?.error || t.failed);
      onDone();
    } catch (failure) { setError(failure instanceof Error ? failure.message : t.failed); setBusy(false); }
  }
  function save(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const body = new FormData(event.currentTarget); body.set("kind", kind); body.set("id", record.id); void send({ method: "PATCH", body }); }
  function remove() { void send({ method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, id: record.id }) }); }

  const label = "flex flex-col gap-1 text-sm font-bold";
  return (
    <div className="fixed inset-0 z-50 !mt-0 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" onKeyDown={(e) => { if (e.key === "Escape" && !busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="payable-change-title" className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card p-5 shadow-xl sm:rounded-2xl">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 id="payable-change-title" className="text-lg font-extrabold">{title}</h2>
            <p className="text-sm text-muted-foreground">{invoice.supplierName || "-"} · {invoice.invoiceNumber}</p>
          </div>
          <button type="button" aria-label={t.close} disabled={busy} onClick={onClose} className="flex h-10 w-10 items-center justify-center rounded-full border text-xl">×</button>
        </div>

        {mode === "delete" ? (
          <div className="space-y-4">
            <p className="flex justify-between rounded-lg bg-muted p-3 text-sm"><span>{record.date.slice(0, 10)}</span><b dir="ltr">{record.amount.toFixed(3)}</b></p>
            <p className="text-sm">{blocked ? t.hasSettlements : settlement ? t.settlementWarning : t.invoiceWarning}</p>
            {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{error}</p>}
            <div className="grid grid-cols-2 gap-2">
              <button type="button" autoFocus disabled={busy} onClick={onClose} className="rounded-xl border p-3 font-bold">{t.cancel}</button>
              <button type="button" disabled={busy || blocked} onClick={remove} className="rounded-xl bg-red-700 p-3 font-bold text-white disabled:opacity-50">{busy ? "..." : t.confirm}</button>
            </div>
          </div>
        ) : (
          <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
            {!settlement && <label className={label}>{t.supplier}<input name="supplierName" required defaultValue={invoice.supplierName ?? ""} className="input-field" /></label>}
            {!settlement && <label className={label}>{t.number}<input name="invoiceNumber" required defaultValue={invoice.invoiceNumber} className="input-field" /></label>}
            <label className={label}>{t.date}<input name="date" required type="date" defaultValue={record.date.slice(0, 10)} className="input-field" /></label>
            <label className={label}>{t.amount}
              <input name="amount" required type="number" inputMode="decimal" dir="ltr" step="0.001" min={!settlement && paid > 0 ? paid.toFixed(3) : "0.001"} max={maxSettlement?.toFixed(3)} defaultValue={record.amount.toFixed(3)} className="input-field" />
            </label>
            {settlement ? <p className="text-xs text-muted-foreground sm:col-span-2">{t.max(maxSettlement!.toFixed(3))}</p> : paid > 0 && <p className="text-xs text-muted-foreground sm:col-span-2">{t.paid(paid.toFixed(3))}</p>}
            {settlement && (
              <fieldset className="sm:col-span-2">
                <legend className="mb-1 text-sm font-bold">{t.method}</legend>
                <div className="flex gap-2">{methods.map((value) => (
                  <label key={value} className="flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-xl border text-sm font-bold has-[:checked]:border-slate-900 has-[:checked]:bg-slate-900 has-[:checked]:text-white">
                    <input type="radio" name="paymentMethod" value={value} defaultChecked={value === settlement.paymentMethod} className="sr-only" />{methodNames[locale][value]}
                  </label>
                ))}</div>
              </fieldset>
            )}
            <label className={`${label} sm:col-span-2`}>{t.note}<input name="notes" defaultValue={record.notes ?? ""} className="input-field" /></label>
            <label className="flex min-h-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed p-3 text-center text-sm sm:col-span-2">
              <input name="file" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="sr-only" onChange={(e) => setFileName(e.target.files?.[0]?.name ?? "")} />
              {fileName ? <b className="text-emerald-700">✓ {fileName}</b> : <><b>{t.file}</b><span className="text-xs text-muted-foreground">{t.keep}</span></>}
            </label>
            {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-800 sm:col-span-2">{error}</p>}
            <div className="grid grid-cols-2 gap-2 sm:col-span-2">
              <button type="button" disabled={busy} onClick={onClose} className="rounded-xl border p-3 font-bold">{t.cancel}</button>
              <button disabled={busy} className="rounded-xl bg-slate-900 p-3 font-bold text-white disabled:opacity-60">{busy ? "..." : t.save}</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
