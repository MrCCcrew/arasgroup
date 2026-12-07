"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ChevronDown, ChevronLeft, GitBranch, Search, Store } from "lucide-react";
import { companyAvatarClasses, companyTypeLabel } from "@/components/modern/company-meta";

export type TreeBranch = { id: string; nameAr: string; activityType: string | null };
export type TreeCompany = { id: string; nameAr: string; type: string; logoUrl?: string | null; parentCompanyId: string | null; employees: number; branches: TreeBranch[] };

function Avatar({ c, size = 36 }: { c: Pick<TreeCompany, "nameAr" | "type" | "logoUrl">; size?: number }) {
  if (c.logoUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={c.logoUrl} alt="" width={size} height={size} className="shrink-0 rounded-[11px] border bg-white object-contain p-0.5" style={{ width: size, height: size }} />;
  }
  return <span className={`flex shrink-0 items-center justify-center rounded-[11px] text-sm font-extrabold ${companyAvatarClasses(c.type)}`} style={{ width: size, height: size }}>{(c.nameAr.replace(/^\s*(شركة|شركه)\s+/, "").trim() || c.nameAr).charAt(0)}</span>;
}

/**
 * Quick access as a tree: parent companies first; opening one shows its sub-companies and
 * branches. A company row opens that company, a branch row opens that branch.
 */
export function CompanyTree({ companies, maxHeight = "26rem" }: { companies: TreeCompany[]; maxHeight?: string }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState("");
  const ids = useMemo(() => new Set(companies.map((c) => c.id)), [companies]);
  const children = useMemo(() => {
    const m = new Map<string, TreeCompany[]>();
    for (const c of companies) if (c.parentCompanyId && ids.has(c.parentCompanyId)) m.set(c.parentCompanyId, [...(m.get(c.parentCompanyId) ?? []), c]);
    return m;
  }, [companies, ids]);
  const roots = companies.filter((c) => !c.parentCompanyId || !ids.has(c.parentCompanyId));
  const q = query.trim();
  const matches = (c: TreeCompany): boolean => !q || c.nameAr.includes(q) || companyTypeLabel(c.type).includes(q) || c.branches.some((b) => b.nameAr.includes(q)) || (children.get(c.id) ?? []).some(matches);

  const renderCompany = (c: TreeCompany, depth: number) => {
    const subs = (children.get(c.id) ?? []).filter(matches);
    const branches = c.branches.filter((b) => !q || b.nameAr.includes(q) || c.nameAr.includes(q));
    const count = subs.length + branches.length;
    const expanded = !!q || !!open[c.id];
    return (
      <li key={c.id} className="flex flex-col gap-1">
        <div className={`flex min-h-11 items-center gap-2 rounded-[14px] border bg-white p-2 transition-colors hover:border-[#A5B4FC] hover:bg-[#EEF2FF] ${depth ? "border-[#EEF0F4]" : "border-[#E4E8F0]"}`}>
          <Link href={`/dashboard/companies/${c.id}`} className="flex min-w-0 flex-1 items-center gap-3">
            <Avatar c={c} size={depth ? 30 : 36} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold text-[#0F172A]" title={c.nameAr}>{c.nameAr}</span>
              <span className="text-xs text-[#5B6577]">{companyTypeLabel(c.type)} · {c.employees} موظف</span>
            </span>
          </Link>
          {count > 0 ? (
            <button type="button" onClick={() => setOpen((o) => ({ ...o, [c.id]: !o[c.id] }))} aria-expanded={expanded} aria-label={`${expanded ? "إخفاء" : "عرض"} فروع ${c.nameAr}`} className="flex h-9 shrink-0 items-center gap-1 rounded-[10px] bg-[#EEF2FF] px-2.5 text-xs font-bold text-[#3B5BDB]">
              <GitBranch size={14} />{count}<ChevronDown size={14} className={`transition-transform ${expanded ? "rotate-180" : ""}`} />
            </button>
          ) : <ChevronLeft size={16} className="shrink-0 text-[#94A3B8]" />}
        </div>
        {expanded && count > 0 && (
          <ul className="ms-5 flex flex-col gap-1 border-s-2 border-[#E4E8F0] ps-3">
            {subs.map((s) => renderCompany(s, depth + 1))}
            {branches.map((b) => (
              <li key={b.id}>
                <Link href={`/dashboard/companies/${c.id}/branches/${b.id}`} className="flex min-h-10 items-center gap-2.5 rounded-[12px] border border-dashed border-[#E4E8F0] bg-[#FAFBFF] px-2.5 py-2 text-sm hover:border-[#A5B4FC] hover:bg-[#EEF2FF]">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] bg-[#FEF6E7] text-[#8A5A00]"><Store size={14} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold text-[#0F172A]" title={b.nameAr}>{b.nameAr}</span>
                    <span className="text-xs text-[#5B6577]">فرع · {companyTypeLabel(b.activityType ?? c.type)}</span>
                  </span>
                  <ChevronLeft size={14} className="shrink-0 text-[#94A3B8]" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  };

  const shown = roots.filter(matches);
  return (
    <div className="flex flex-col gap-2">
      <label className="flex h-10 items-center gap-2 rounded-xl border border-[#E4E8F0] bg-white px-3">
        <Search size={15} className="text-[#5B6577]" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ابحث عن شركة أو فرع" aria-label="ابحث عن شركة أو فرع" className="w-full border-0 bg-transparent text-sm outline-none" />
      </label>
      <ul className="flex flex-col gap-1.5 overflow-y-auto overscroll-contain pe-1" style={{ maxHeight }}>
        {shown.map((c) => renderCompany(c, 0))}
        {!shown.length && <li className="p-3 text-center text-sm text-[#5B6577]">لا توجد نتائج</li>}
      </ul>
    </div>
  );
}
