"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Bike, Building2, Car, ChevronDown, Cigarette, Gift, GitBranch, GraduationCap, HardHat, Scissors, Search, Shirt, ShoppingBasket, Smartphone, Store, X, type LucideIcon } from "lucide-react";
import { companyAvatarClasses, companyTypeLabel } from "@/components/modern/company-meta";

export type TreeBranch = { id: string; nameAr: string; activityType: string | null };
export type TreeCompany = { id: string; nameAr: string; type: string; logoUrl?: string | null; parentCompanyId: string | null; employees: number; branches: TreeBranch[] };

const ICONS: Record<string, LucideIcon> = { DELIVERY: Bike, CAR_WASH: Car, CONTRACTING: HardHat, TRADING_CONTRACTING: HardHat, GROCERY: ShoppingBasket, CLOTHING_RETAIL: Shirt, TAILORING: Scissors, FABRIC_RETAIL: Scissors, TAILORING_FABRIC_RETAIL: Scissors, BARBER_SALON: Scissors, TOBACCO_SHISHA: Cigarette, MOBILE_REPAIR_ACCESSORIES: Smartphone, GIFTS_RETAIL: Gift, EDUCATION_SERVICES: GraduationCap };
const KINDS: { label: string; types: string[] }[] = [
  { label: "تجارة عامة", types: ["GENERAL_TRADING", "TRADING", "TRADING_CONTRACTING"] },
  { label: "مقاولات", types: ["CONTRACTING", "TRADING_CONTRACTING"] },
  { label: "بقالات", types: ["GROCERY"] },
  { label: "محلات", types: ["CLOTHING_RETAIL", "FABRIC_RETAIL", "TAILORING_FABRIC_RETAIL", "GIFTS_RETAIL", "TOBACCO_SHISHA", "MOBILE_REPAIR_ACCESSORIES"] },
  { label: "خياطة وصالونات", types: ["TAILORING", "TAILORING_FABRIC_RETAIL", "BARBER_SALON"] },
  { label: "توصيل وغسيل", types: ["DELIVERY", "CAR_WASH"] },
];
const RECENT_KEY = "aras-recent-companies"; const FIRST = 12;
// Names were typed in more than one spelling (شركة/شركه, الهاني/الهانى), so search ignores the difference.
const plain = (text: string) => text.replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/\s+/g, " ").trim();
const shortName = (name: string) => name.replace(/^\s*(شركة|شركه)\s+/, "").trim() || name;

function Mark({ type, logoUrl, small }: { type: string; logoUrl?: string | null; small?: boolean }) {
  const box = small ? "h-9 w-9 rounded-xl" : "h-14 w-14 rounded-2xl"; const Icon = ICONS[type] ?? Building2;
  // eslint-disable-next-line @next/next/no-img-element
  if (logoUrl) return <img src={logoUrl} alt="" className={`${box} shrink-0 border border-[#E4E8F0] bg-white object-contain p-1`} />;
  return <span className={`${box} flex shrink-0 items-center justify-center ${companyAvatarClasses(type)}`}><Icon size={small ? 18 : 26} strokeWidth={1.9} /></span>;
}

/** The way into every company and branch: search, activity filters, then one large card per company. */
export function CompanyLauncher({ companies }: { companies: TreeCompany[] }) {
  const [query, setQuery] = useState(""); const [kind, setKind] = useState<string | null>(null); const [all, setAll] = useState(false); const [open, setOpen] = useState<string | null>(null); const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => { try { const saved = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"); if (Array.isArray(saved)) setRecent(saved.filter((id) => typeof id === "string")); } catch { /* private window: no recent list */ } }, []);
  const remember = (id: string) => { try { localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...recent.filter((other) => other !== id)].slice(0, 4))); } catch { /* not kept */ } };

  const { roots, subsOf } = useMemo(() => {
    const ids = new Set(companies.map((c) => c.id)); const map = new Map<string, TreeCompany[]>();
    for (const c of companies) if (c.parentCompanyId && ids.has(c.parentCompanyId)) map.set(c.parentCompanyId, [...(map.get(c.parentCompanyId) ?? []), c]);
    return { roots: companies.filter((c) => !c.parentCompanyId || !ids.has(c.parentCompanyId)).sort((a, b) => b.employees - a.employees || a.nameAr.localeCompare(b.nameAr, "ar")), subsOf: map };
  }, [companies]);
  const q = plain(query); const hit = (name: string, type: string) => plain(name).includes(q) || plain(companyTypeLabel(type)).includes(q);
  const types = KINDS.find((k) => k.label === kind)?.types;
  const inKind = (c: TreeCompany): boolean => !types || types.includes(c.type) || c.branches.some((b) => types.includes(b.activityType ?? "")) || (subsOf.get(c.id) ?? []).some(inKind);
  const inSearch = (c: TreeCompany): boolean => !q || hit(c.nameAr, c.type) || c.branches.some((b) => hit(b.nameAr, b.activityType ?? c.type)) || (subsOf.get(c.id) ?? []).some(inSearch);
  const found = roots.filter((c) => inKind(c) && inSearch(c)); const cut = !q && !kind && !all && found.length > FIRST + 2; const shown = cut ? found.slice(0, FIRST) : found;
  const kinds = KINDS.map((k) => ({ ...k, count: roots.filter((c) => { const has = (x: TreeCompany): boolean => k.types.includes(x.type) || x.branches.some((b) => k.types.includes(b.activityType ?? "")) || (subsOf.get(x.id) ?? []).some(has); return has(c); }).length })).filter((k) => k.count > 0);
  const last = recent.map((id) => companies.find((c) => c.id === id)).filter((c): c is TreeCompany => !!c);

  return (
    <section aria-labelledby="launcher-title" className="rounded-[24px] border border-[#E4E8F0] bg-white p-4 text-[#0F172A] shadow-[0_2px_12px_rgba(15,23,42,0.04)] md:p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div><h2 id="launcher-title" className="text-xl font-extrabold md:text-2xl">هتشتغل على أنهي شركة؟</h2><p className="mt-1 text-sm text-[#5B6577]">دوس على كارت الشركة عشان تدخل عليها. الفروع جوه كل كارت.</p></div>
        <label className="flex h-12 w-full items-center gap-2.5 rounded-2xl border border-[#CBD2DF] bg-white px-4 focus-within:border-[#3B5BDB] focus-within:ring-4 focus-within:ring-[#3B5BDB]/15 md:w-96">
          <Search size={18} className="shrink-0 text-[#5B6577]" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="اكتب اسم الشركة أو الفرع" aria-label="ابحث عن شركة أو فرع" className="min-w-0 flex-1 border-0 bg-transparent text-base outline-none" />
          {query && <button type="button" onClick={() => setQuery("")} aria-label="مسح البحث" className="flex h-8 w-8 items-center justify-center rounded-full text-[#5B6577] hover:bg-[#F1F4F9]"><X size={16} /></button>}
        </label>
      </div>

      {kinds.length > 1 && <div role="group" aria-label="نوع النشاط" className="mt-4 flex gap-2 overflow-x-auto pb-1">
        {[{ label: "الكل", count: roots.length }, ...kinds].map((k, i) => { const on = i === 0 ? !kind : kind === k.label; return <button key={k.label} type="button" aria-pressed={on} onClick={() => setKind(i === 0 ? null : k.label)} className={`flex h-10 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-bold transition-colors ${on ? "border-[#0F172A] bg-[#0F172A] text-white" : "border-[#E4E8F0] bg-white text-[#334155] hover:border-[#94A3B8]"}`}>{k.label}<span className={`text-xs ${on ? "text-white/75" : "text-[#5B6577]"}`}>{k.count}</span></button>; })}
      </div>}

      {last.length > 0 && !q && !kind && companies.length > 4 && <div className="mt-4 flex flex-wrap items-center gap-2"><span className="text-sm text-[#5B6577]">آخر حاجة فتحتها:</span>{last.map((c) => <Link key={c.id} href={`/dashboard/companies/${c.id}`} onClick={() => remember(c.id)} className="inline-flex min-h-10 max-w-full items-center rounded-full bg-[#EEF2FF] px-4 text-sm font-bold text-[#3730A3] hover:bg-[#E0E7FF]"><span className="truncate">{shortName(c.nameAr)}</span></Link>)}</div>}

      <ul className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {shown.map((c) => {
          const subs = subsOf.get(c.id) ?? []; const count = subs.length + c.branches.length; const self = !q || hit(c.nameAr, c.type);
          const label = !subs.length ? "الفروع" : !c.branches.length ? "الشركات التابعة" : "الفروع والشركات التابعة";
          // A search that matched a branch opens its company on that branch.
          const expanded = count > 0 && (open === c.id || (!!q && !self));
          const show = (name: string, type: string) => !q || self || hit(name, type);
          return (
            <li key={c.id} className={`flex flex-col rounded-[20px] border bg-white transition-[border-color,box-shadow] motion-reduce:transition-none ${expanded ? "border-[#3B5BDB] sm:col-span-full" : "border-[#E4E8F0] hover:border-[#3B5BDB] hover:shadow-[0_8px_24px_rgba(59,91,219,0.12)]"}`}>
              <Link href={`/dashboard/companies/${c.id}`} onClick={() => remember(c.id)} className="group flex flex-1 items-center gap-4 rounded-[20px] p-4 outline-offset-2">
                <Mark type={c.type} logoUrl={c.logoUrl} />
                <span className="min-w-0 flex-1"><span className="line-clamp-2 text-base font-extrabold leading-snug" title={c.nameAr}>{shortName(c.nameAr)}</span><span className="mt-1 block text-[13px] text-[#5B6577]">{companyTypeLabel(c.type)}{c.employees > 0 && ` · ${c.employees} موظف`}</span></span>
                <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#EEF2FF] text-[#3B5BDB] transition-colors group-hover:bg-[#3B5BDB] group-hover:text-white motion-reduce:transition-none"><ArrowLeft size={18} /></span>
              </Link>
              {count > 0 && <button type="button" aria-expanded={expanded} onClick={() => setOpen(open === c.id ? null : c.id)} className="mx-4 mb-3 flex min-h-10 items-center gap-2 rounded-xl bg-[#F5F7FB] px-3 text-sm font-bold text-[#334155] hover:bg-[#EAEEF6]"><GitBranch size={16} className="text-[#5B6577]" />{`${expanded ? "إخفاء" : "عرض"} ${label}${expanded ? "" : ` (${count})`}`}<ChevronDown size={16} className={`ms-auto transition-transform motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`} /></button>}
              {expanded && <ul className="grid grid-cols-1 gap-2 px-4 pb-4 sm:grid-cols-2 xl:grid-cols-3">
                {[...subs.map((s) => ({ id: s.id, name: s.nameAr, type: s.type, logoUrl: s.logoUrl, href: `/dashboard/companies/${s.id}`, note: `شركة تابعة${s.employees > 0 ? ` · ${s.employees} موظف` : ""}` })), ...c.branches.map((b) => ({ id: b.id, name: b.nameAr, type: b.activityType ?? c.type, logoUrl: null, href: `/dashboard/companies/${c.id}/branches/${b.id}`, note: `فرع · ${companyTypeLabel(b.activityType ?? c.type)}` }))].filter((item) => show(item.name, item.type)).map((item) => (
                  <li key={item.id}><Link href={item.href} onClick={() => remember(item.href.includes("/branches/") ? c.id : item.id)} className="flex min-h-14 items-center gap-3 rounded-2xl border border-[#E4E8F0] px-3 py-2 hover:border-[#3B5BDB] hover:bg-[#F8FAFF]"><Mark type={item.type} logoUrl={item.logoUrl} small /><span className="min-w-0 flex-1"><span className="line-clamp-2 text-sm font-bold leading-snug">{item.name}</span><span className="text-xs text-[#5B6577]">{item.note}</span></span><ArrowLeft size={16} aria-hidden className="shrink-0 text-[#5B6577]" /></Link></li>
                ))}
              </ul>}
            </li>
          );
        })}
      </ul>
      {found.length === 0 && <div className="mt-2 flex flex-col items-center gap-2 py-8 text-center text-sm text-[#5B6577]"><Store size={28} aria-hidden /><p>مفيش شركة أو فرع بالاسم ده.</p><button type="button" onClick={() => { setQuery(""); setKind(null); }} className="font-bold text-[#3B5BDB] underline">اعرض كل الشركات</button></div>}
      {cut && <button type="button" onClick={() => setAll(true)} className="mt-4 h-12 w-full rounded-2xl border border-[#CBD2DF] text-sm font-bold text-[#334155] hover:border-[#3B5BDB] hover:text-[#3B5BDB]">عرض باقي الشركات ({found.length - FIRST})</button>}
    </section>
  );
}
