import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { FileText, Receipt, Store, Upload, UserRoundPlus, Users } from "lucide-react";
import { Header } from "@/components/layout/header";
import { getSession } from "@/lib/auth/session";
import { canAccessBranch, canAccessCompany, hasPermission } from "@/lib/auth/permissions";
import { prisma } from "@/lib/db";
import { companyTypeLabel } from "@/components/modern/company-meta";
import { isRetailActivity } from "@/lib/retail/activity";

/** One branch as its own place: its license, staff and (for shop branches) its sales and accounts. */
export default async function BranchPage({ params }: { params: Promise<{ companyId: string; branchId: string }> }) {
  const session = await getSession();
  if (!session) redirect("/login");
  const { companyId, branchId } = await params;
  if (!canAccessCompany(session, companyId) || !canAccessBranch(session, branchId)) redirect("/dashboard");

  const branch = await prisma.branch.findFirst({
    where: { id: branchId, companyId },
    select: { id: true, nameAr: true, activityType: true, isActive: true, company: { select: { nameAr: true, type: true } }, licenses: { select: { id: true, licenseNumber: true, commercialNameAr: true, status: true, licenseExpiryDate: true }, orderBy: { licenseNumber: "asc" } } },
  });
  if (!branch) notFound();

  const activity = (branch.activityType as string | null) ?? (branch.company.type as string);
  const retail = isRetailActivity(activity);
  const base = `/dashboard/companies/${companyId}`;
  const [employees, sales, expenses, purchases] = await Promise.all([
    prisma.employee.count({ where: { branchId, isDeleted: false, isActive: true } }),
    retail ? prisma.grocerySaleInvoice.aggregate({ where: { companyId, branchId }, _sum: { amount: true }, _count: true }) : null,
    retail ? prisma.groceryOperatingExpense.aggregate({ where: { companyId, branchId }, _sum: { amount: true } }) : null,
    retail ? prisma.groceryPurchaseInvoice.aggregate({ where: { companyId, branchId }, _sum: { amount: true } }) : null,
  ]);
  const money = (v: unknown) => Number(v ?? 0).toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const canOps = hasPermission(session, "GROCERY_SUBMISSIONS", "VIEW", { companyId });
  const actions = [
    retail && canOps && { href: `${base}/grocery/submissions?branchId=${branchId}`, label: "تسجيل عمليات الفرع", hint: "مبيعات ومشتريات ومصروفات وإيداعات", icon: <Upload size={20} /> },
    retail && canOps && { href: `${base}/grocery?branchId=${branchId}`, label: "أرقام الفرع وعملياته", hint: "المبيعات والمشتريات والمصروفات وآخر العمليات", icon: <Store size={20} /> },
    { href: `${base}/hr/employees?branchId=${branchId}`, label: "موظفين الفرع", hint: `${employees} موظف نشط`, icon: <Users size={20} /> },
    retail && hasPermission(session, "GROCERY", "UPDATE", { companyId }) && { href: `${base}/grocery/accounts`, label: "حسابات موظفي العمليات", hint: "حسابات البوابة للفرع", icon: <UserRoundPlus size={20} /> },
    retail && canOps && { href: `${base}/grocery/payables`, label: "فواتير الموردين الآجلة", hint: "على مستوى الشركة", icon: <Receipt size={20} /> },
  ].filter(Boolean) as { href: string; label: string; hint: string; icon: React.ReactNode }[];

  return (
    <div>
      <Header companyId={companyId} title={branch.nameAr} subtitle={`فرع من ${branch.company.nameAr} · ${companyTypeLabel(activity)}`} />
      <div className="page-container space-y-5">
        {retail && (
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="section-card"><p className="text-sm text-muted-foreground">المبيعات</p><b className="text-2xl" dir="ltr">{money(sales?._sum.amount)}</b><p className="text-xs text-muted-foreground">{sales?._count ?? 0} عملية</p></div>
            <div className="section-card"><p className="text-sm text-muted-foreground">المشتريات</p><b className="text-2xl" dir="ltr">{money(purchases?._sum.amount)}</b></div>
            <div className="section-card"><p className="text-sm text-muted-foreground">المصروفات</p><b className="text-2xl" dir="ltr">{money(expenses?._sum.amount)}</b></div>
          </section>
        )}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {actions.map((a) => (
            <Link key={a.href} href={a.href} className="section-card flex items-center gap-3 transition-colors hover:border-primary/50">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">{a.icon}</span>
              <span className="min-w-0"><b className="block">{a.label}</b><span className="text-xs text-muted-foreground">{a.hint}</span></span>
            </Link>
          ))}
        </section>
        <section className="section-card">
          <h2 className="mb-3 flex items-center gap-2 font-bold"><FileText size={18} /> تراخيص الفرع</h2>
          {branch.licenses.length ? (
            <div className="divide-y">
              {branch.licenses.map((l) => (
                <Link key={l.id} href={`${base}/licenses/${l.id}`} className="flex flex-wrap items-center justify-between gap-2 py-3 hover:text-primary">
                  <span><b>{l.licenseNumber}</b> · {l.commercialNameAr}</span>
                  <span className="flex items-center gap-2 text-sm">
                    {l.licenseExpiryDate && <span className="text-muted-foreground">ينتهي {l.licenseExpiryDate.toISOString().slice(0, 10)}</span>}
                    <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${l.status === "ACTIVE" ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>{l.status === "ACTIVE" ? "ساري" : "ملغي"}</span>
                  </span>
                </Link>
              ))}
            </div>
          ) : <p className="text-sm text-muted-foreground">لا يوجد ترخيص مربوط بالفرع.</p>}
        </section>
      </div>
    </div>
  );
}
