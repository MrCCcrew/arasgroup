"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function OpenPartnerAccounts({ companyId }: { companyId: string }) {
  const router = useRouter(); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function open() {
    setBusy(true); setError("");
    try { const body = await (await fetch(`/api/companies/${companyId}/partners`, { method: "POST" })).json(); if (!body.success) throw new Error(body.error); router.refresh(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "حدث خطأ"); }
    setBusy(false);
  }
  return <div><button type="button" disabled={busy} onClick={open} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60">{busy ? "جاري الفتح..." : "فتح حساب جاري لكل شريك"}</button>{error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}</div>;
}
