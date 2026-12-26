import { NextResponse } from "next/server";
import { z } from "zod";
import { PERMIT_MONTHS } from "@/lib/hr/temporary-permit-dates";
import { PermitError } from "@/lib/hr/temporary-permits";

export const daySchema = (message: string) => z.string({ required_error: message }).regex(/^\d{4}-\d{2}-\d{2}$/, message).refine((value) => new Date(value).toString() !== "Invalid Date" && new Date(value).toISOString().startsWith(value), message);

/** The end date is never taken from the request: it follows from the start and the duration. */
export const permitTermsSchema = z.object({
  sponsorFileNumber: z.string().trim().min(1, "اكتب رقم ملف الشركة").max(100),
  durationMonths: z.coerce.number().refine((value) => PERMIT_MONTHS.some((months) => months === value), "اختر مدة إذن العمل"),
  startDate: daySchema("اختر تاريخ البداية"),
  notes: z.string().trim().max(1000).nullish(),
});
export const permitTerms = (data: z.infer<typeof permitTermsSchema>) => ({ sponsorFileNumber: data.sponsorFileNumber, durationMonths: data.durationMonths, startDate: new Date(data.startDate), notes: data.notes || null });

export function permitFailed(error: unknown) {
  if (error instanceof PermitError) return NextResponse.json({ success: false, error: error.message, existing: error.existing }, { status: error.status });
  if ((error as { code?: string })?.code === "P2002") return NextResponse.json({ success: false, error: "الرقم المدني مسجل في الشركة بالفعل" }, { status: 409 });
  console.error("TEMPORARY_PERMIT_ERROR", error);
  return NextResponse.json({ success: false, error: "تعذر الحفظ؛ لم يتغير شيء" }, { status: 500 });
}
