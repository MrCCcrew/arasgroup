import Link from "next/link";
import { redirect } from "next/navigation";
import { Header } from "@/components/layout/header";
import { OpenPartnerAccounts } from "@/components/companies/open-partner-accounts";
import { getSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { NATIONALITY_LABELS, companyPartnership, partnerMark } from "@/lib/companies/partners";
import { prisma } from "@/lib/db";

export default async function PartnersPage({ params }: { params: Promise<{ companyId: string }> }) {
  const session = await getSession(); if (!session) redirect("/login");
  const { companyId } = await params; const base = `/dashboard/companies/${companyId}`;
  if (!session.isSuperAdmin && !hasPermission(session, "ACCOUNTING", "VIEW", { companyId })) redirect(base);
  const [{ license, contract, problems }, company] = await Promise.all([companyPartnership(companyId), prisma.company.findUnique({ where: { id: companyId }, select: { parentCompany: { select: { id: true, nameAr: true } } } })]);
  const partners = contract?.partners ?? [];
  const accounts = new Map((await prisma.chartOfAccount.findMany({ where: { companyId, notes: { in: partners.map((p) => partnerMark(p.civilId?.trim() ?? "")) } }, select: { id: true, notes: true } })).map((a) => [a.notes, a.id]));
  const missing = partners.some((p) => /^\d{12}$/.test(p.civilId?.trim() ?? "") && !accounts.has(partnerMark(p.civilId!.trim())));
  const canOpen = session.isSuperAdmin || hasPermission(session, "ACCOUNTING", "CREATE", { companyId });
  return (
    <div>
      <Header companyId={companyId} title="الشركاء" subtitle="من عقد التأسيس الساري على الترخيص الرئيسي" actions={license ? <Link href={`${base}/licenses/${license.id}`} className="rounded-lg border px-4 py-2 text-sm font-medium">فتح عقد التأسيس</Link> : undefined} />
      <div className="page-container space-y-4">
        {company?.parentCompany && <p className="rounded-lg border bg-card p-3 text-sm">الشركة دي تابعة لـ <Link className="font-medium underline" href={`/dashboard/companies/${company.parentCompany.id}/accounting/partners`}>{company.parentCompany.nameAr}</Link>. لو هي جزء منها قانونياً، الشركاء يتسجلوا هناك.</p>}
        {problems.length ? <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><p className="font-bold">قبل أي توزيع أرباح لازم يتصلح:</p><ul className="mt-1 list-disc ps-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul></div> : <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">بيانات الشركاء كاملة في النظام. تطابقها مع السجل التجاري مراجعته على المحامي.</p>}
        {license && <p className="text-sm text-muted-foreground">الترخيص {license.licenseNumber} · رأس المال المسجل: {license.capital ? `${Number(license.capital).toFixed(3)} د.ك` : "مش مكتوب"}</p>}
        {partners.length > 0 && <div className="overflow-x-auto rounded-xl border bg-card"><table className="ar-table w-full"><thead><tr><th>الشريك</th><th>الرقم المدني</th><th>الجنسية</th><th>النسبة</th><th>الحساب الجاري</th></tr></thead><tbody>{partners.map((p) => { const account = accounts.get(partnerMark(p.civilId?.trim() ?? "")); return <tr key={p.id}><td>{p.nameAr}{p.isDirector ? " (مدير)" : ""}</td><td>{p.civilId || "-"}</td><td>{NATIONALITY_LABELS[p.nationality ?? ""] ?? "-"}</td><td>{Number(p.sharePercent)}%</td><td>{account ? <Link className="underline" href={`${base}/accounting/reports/account-ledger?accountId=${account}`}>كشف الحساب</Link> : "لسه ما اتفتحش"}</td></tr>; })}</tbody></table></div>}
        {canOpen && missing && <OpenPartnerAccounts companyId={companyId} />}
      </div>
    </div>
  );
}
