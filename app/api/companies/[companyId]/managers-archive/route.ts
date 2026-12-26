import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { requireRequestSession } from "@/lib/auth/access";
import { managersArchive } from "@/lib/archive/managers-archive";

/** Excel copy of the closed managers section (system administrator only). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ companyId: string }> }) {
  const session = await requireRequestSession(request);
  if (session instanceof NextResponse) return session;
  if (!session.isSuperAdmin) return NextResponse.json({ success: false, error: "الأرشيف متاح لمدير النظام فقط" }, { status: 403 });
  const { companyId } = await params;
  const book = XLSX.utils.book_new(); book.Workbook = { Views: [{ RTL: true }] };
  for (const sheet of await managersArchive(companyId)) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([sheet.cols, ...sheet.rows]), sheet.name);
  return new NextResponse(new Uint8Array(XLSX.write(book, { type: "buffer", bookType: "xlsx" })), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": 'attachment; filename="managers-archive.xlsx"', "Cache-Control": "no-store" } });
}
