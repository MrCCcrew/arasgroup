import { redirect } from "next/navigation";
import { Header } from "@/components/layout/header";
import { getSession } from "@/lib/auth/session";
import { managersArchive } from "@/lib/archive/managers-archive";

export default async function ManagersArchivePage({ params }: { params: Promise<{ companyId: string }> }) {
  const session = await getSession(); if (!session) redirect("/login");
  const { companyId } = await params; if (!session.isSuperAdmin) redirect(`/dashboard/companies/${companyId}`);
  const sheets = await managersArchive(companyId);
  return (
    <div>
      <Header companyId={companyId} title="أرشيف المسؤولين والمديرين" subtitle="للقراءة فقط" actions={<a href={`/api/companies/${companyId}/managers-archive`} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">تنزيل Excel</a>} />
      <div className="page-container space-y-5">
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">القسم اتقفل. السجلات محفوظة زي ما كانت، ومفيش إضافة أو تعديل أو حذف.</p>
        {sheets.map((sheet) => (
          <section key={sheet.name} className="space-y-2">
            <h2 className="font-bold">{sheet.name} ({sheet.rows.length})</h2>
            {sheet.rows.length > 0 && <div className="overflow-x-auto rounded-xl border bg-card"><table className="ar-table w-full"><thead><tr>{sheet.cols.map((col) => <th key={col}>{col}</th>)}</tr></thead><tbody>{sheet.rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{typeof cell === "number" && ["المبلغ", "المطلوب", "الرسوم الفعلية", "المدفوع", "الرواتب", "عمولة البنك", "المبلغ الشهري"].includes(sheet.cols[j]) ? cell.toFixed(3) : cell}</td>)}</tr>)}</tbody></table></div>}
          </section>
        ))}
      </div>
    </div>
  );
}
