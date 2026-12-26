import Link from "next/link";
import { redirect } from "next/navigation";
import { Header } from "@/components/layout/header";
import { OpenPartnerAccounts } from "@/components/companies/open-partner-accounts";
import { getSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { BENEFICIAL_SHARE, NATIONALITY_LABELS, companyOwnership, companyPartnership, investmentMark, partnerMark } from "@/lib/companies/partners";
import { prisma } from "@/lib/db";

export default async function PartnersPage({ params }: { params: Promise<{ companyId: string }> }) {
  const session = await getSession(); if (!session) redirect("/login");
  const { companyId } = await params; const base = `/dashboard/companies/${companyId}`;
  if (!session.isSuperAdmin && !hasPermission(session, "ACCOUNTING", "VIEW", { companyId })) redirect(base);
  const [{ license, contract, problems }, { owners, gaps, holdings }, company] = await Promise.all([companyPartnership(companyId), companyOwnership(companyId), prisma.company.findUnique({ where: { id: companyId }, select: { parentCompany: { select: { id: true, nameAr: true } } } })]);
  const partners = contract?.partners ?? [];
  const wanted = [...partners.map(partnerMark), ...holdings.map((h) => investmentMark(h.companyId))].filter((mark): mark is string => !!mark);
  const accounts = new Map((await prisma.chartOfAccount.findMany({ where: { companyId, notes: { in: wanted } }, select: { id: true, notes: true } })).map((a) => [a.notes, a.id]));
  const canOpen = session.isSuperAdmin || hasPermission(session, "ACCOUNTING", "CREATE", { companyId });
  const manager = partners.filter((p) => p.isDirector).map((p) => p.nameAr).join("، ") || license?.managerName;
  const ledger = (mark: string | null) => { const id = mark ? accounts.get(mark) : undefined; return id ? <Link className="underline" href={`${base}/accounting/reports/account-ledger?accountId=${id}`}>كشف الحساب</Link> : "لسه ما اتفتحش"; };
  return (
    <div>
      <Header companyId={companyId} title="الشركاء" subtitle="من عقد التأسيس الساري على الترخيص الرئيسي" actions={license ? <Link href={`${base}/licenses/${license.id}`} className="rounded-lg border px-4 py-2 text-sm font-medium">فتح عقد التأسيس</Link> : undefined} />
      <div className="page-container space-y-4">
        {company?.parentCompany && <p className="rounded-lg border bg-card p-3 text-sm">الشركة دي تابعة لـ <Link className="font-medium underline" href={`/dashboard/companies/${company.parentCompany.id}/accounting/partners`}>{company.parentCompany.nameAr}</Link>. لو هي جزء منها قانونياً، الشركاء يتسجلوا هناك.</p>}
        {problems.length ? <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><p className="font-bold">قبل أي توزيع أرباح لازم يتصلح:</p><ul className="mt-1 list-disc ps-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul></div> : <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">بيانات الشركاء كاملة في النظام. تطابقها مع السجل التجاري مراجعته على المحامي.</p>}
        {license && <p className="text-sm text-muted-foreground">الترخيص {license.licenseNumber} · رأس المال المسجل: {license.capital ? `${Number(license.capital).toFixed(3)} د.ك` : "مش مكتوب"} · المدير: {manager || "مش محدد"}</p>}
        {partners.length > 0 && <div className="overflow-x-auto rounded-xl border bg-card"><table className="ar-table w-full"><thead><tr><th>الشريك</th><th>الصفة</th><th>الجنسية</th><th>النسبة</th><th>الحساب الجاري</th></tr></thead><tbody>{partners.map((p) => <tr key={p.id}><td>{p.nameAr}</td><td>{p.partnerCompanyId ? "شركة شريكة" : p.isDirector ? "شريك ومدير" : "شريك فقط"}</td><td>{NATIONALITY_LABELS[p.nationality ?? ""] ?? "-"}</td><td>{Number(p.sharePercent)}%</td><td>{ledger(partnerMark(p))}</td></tr>)}</tbody></table></div>}
        {(owners.length > 0 || gaps.length > 0) && <section className="space-y-2"><h2 className="font-bold">الملاك النهائيين</h2><p className="text-sm text-muted-foreground">الأشخاص اللي ورا الشركات الشريكة، بنسبتهم الفعلية هنا.</p>{gaps.map((gap) => <p key={gap} className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{gap}</p>)}{owners.length > 0 && <div className="overflow-x-auto rounded-xl border bg-card"><table className="ar-table w-full"><thead><tr><th>الاسم</th><th>النسبة الفعلية</th><th>عن طريق</th><th>المستفيد الفعلي</th></tr></thead><tbody>{owners.map((o) => <tr key={o.key}><td>{o.nameAr}</td><td>{o.percent}%</td><td>{o.through.join("، ") || "مباشر"}</td><td>{o.percent >= BENEFICIAL_SHARE ? `${BENEFICIAL_SHARE}% أو أكتر، راجع الإفصاح` : "-"}</td></tr>)}</tbody></table></div>}</section>}
        {holdings.length > 0 && <section className="space-y-2"><h2 className="font-bold">شركات الشركة دي شريكة فيها</h2><div className="overflow-x-auto rounded-xl border bg-card"><table className="ar-table w-full"><thead><tr><th>الشركة</th><th>النسبة</th><th>حساب الاستثمار</th></tr></thead><tbody>{holdings.map((h) => <tr key={h.companyId}><td>{h.nameAr}</td><td>{h.percent}%</td><td>{ledger(investmentMark(h.companyId))}</td></tr>)}</tbody></table></div></section>}
        {canOpen && wanted.some((mark) => !accounts.has(mark)) && <OpenPartnerAccounts companyId={companyId} />}
      </div>
    </div>
  );
}
