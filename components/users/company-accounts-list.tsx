import Link from "next/link";

export type CompanyAccountRow = {
  id: string;
  nameAr: string;
  email: string;
  isActive: boolean;
  label: string;
  companyId: string | null;
  companyName: string;
  branchName: string | null;
  createdAt: Date;
};

/** Where each kind of company account is managed (created, reset, disabled). */
function manageHref(row: CompanyAccountRow) {
  if (!row.companyId) return null;
  const base = `/dashboard/companies/${row.companyId}`;
  if (row.label.includes("محل")) return `${base}/grocery/accounts`;
  if (row.label.includes("مقاولات")) return `${base}/contracting`;
  if (row.label.includes("سائق") || row.label.includes("غسيل")) return `${base}/driver-accounts`;
  return base;
}

export function CompanyAccountsList({ rows, editableIds = [] }: { rows: CompanyAccountRow[]; editableIds?: string[] }) {
  const editable = new Set(editableIds);
  const byCompany = new Map<string, CompanyAccountRow[]>();
  for (const r of rows) {
    const key = r.companyName;
    byCompany.set(key, [...(byCompany.get(key) ?? []), r]);
  }
  const companies = [...byCompany.entries()].sort(([a], [b]) => a.localeCompare(b, "ar"));
  if (!rows.length) return <p className="section-card text-muted-foreground">لا توجد حسابات شركات أو فروع.</p>;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        حسابات اتعملت من جوه الشركات والفروع لموظفيها (سواقين، عمال غسيل، موظفي المحلات والصالونات، مواقع المقاولات، الشركاء).
        بتتدار من صفحة الشركة نفسها، والموظف بيشوف بوابته أو شركته بس.
      </p>
      {companies.map(([company, list]) => {
        const branches = new Map<string, CompanyAccountRow[]>();
        for (const r of list) branches.set(r.branchName ?? "", [...(branches.get(r.branchName ?? "") ?? []), r]);
        return (
          <details key={company} className="section-card" open={companies.length <= 4}>
            <summary className="flex cursor-pointer items-center justify-between gap-3 font-bold">
              <span>{company}</span>
              <span className="rounded-full bg-muted px-3 py-1 text-xs">{list.length} حساب · {list.filter((r) => r.isActive).length} نشط</span>
            </summary>
            <div className="mt-3 space-y-3">
              {[...branches.entries()].sort(([a], [b]) => a.localeCompare(b, "ar")).map(([branch, items]) => (
                <div key={branch || "-"}>
                  <h3 className="mb-1 text-sm font-bold text-muted-foreground">{branch ? `فرع: ${branch}` : "مستوى الشركة"}</h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <tbody>
                        {items.map((r) => {
                          const href = manageHref(r);
                          return (
                            <tr key={r.id} className="border-t">
                              <td className="p-2 font-bold">{r.nameAr}</td>
                              <td className="p-2 text-muted-foreground" dir="ltr">{r.email}</td>
                              <td className="p-2"><span className="rounded-full bg-muted px-2 py-0.5 text-xs">{r.label}</span></td>
                              <td className="p-2">{r.isActive ? <span className="text-emerald-700">نشط</span> : <span className="text-red-700">موقوف</span>}</td>
                              <td className="p-2 space-x-3 rtl:space-x-reverse">
                                {editable.has(r.id) && <a href={`#user-${r.id}`} className="font-bold text-primary underline">الصلاحيات</a>}
                                {href && <Link href={href} className="text-primary underline">إدارة</Link>}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          </details>
        );
      })}
    </div>
  );
}
