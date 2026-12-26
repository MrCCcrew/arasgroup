import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { assertCompanyAccess, assertPermission, requireRequestSession } from "@/lib/auth/access";
import { editPermit, endPermit, PermitError, renewPermit } from "@/lib/hr/temporary-permits";
import { kuwaitToday } from "@/lib/hr/temporary-permit-dates";
import { daySchema, permitFailed, permitTerms, permitTermsSchema } from "../shared";

const schema = z.discriminatedUnion("action", [
  permitTermsSchema.extend({ action: z.literal("RENEW") }),
  permitTermsSchema.extend({ action: z.literal("EDIT") }),
  z.object({ action: z.literal("END"), date: daySchema("اختر تاريخ الإنهاء"), staysEmployed: z.boolean({ required_error: "اختر وضع الموظف بعد الإذن" }), residencyMoved: z.boolean().default(false) }),
]);

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ permitId: string }> }) {
  const session = await requireRequestSession(request); if (session instanceof NextResponse) return session;
  try {
    const { permitId } = await params;
    const permit = await prisma.temporaryWorkPermit.findUnique({ where: { id: permitId }, select: { companyId: true, employee: { select: { companyId: true } } } });
    if (!permit) throw new PermitError("إذن العمل غير موجود", 404);
    const denied = assertCompanyAccess(session, permit.companyId) ?? assertPermission(session, "HR", "UPDATE", { companyId: permit.companyId }) ?? assertCompanyAccess(session, permit.employee.companyId) ?? assertPermission(session, "HR", "UPDATE", { companyId: permit.employee.companyId }); if (denied) return denied;
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new PermitError(parsed.error.errors[0].message);
    const data = parsed.data;
    if (data.action === "RENEW") await renewPermit(permitId, session.id, permitTerms(data));
    else if (data.action === "EDIT") await editPermit(permitId, session.id, permitTerms(data));
    else {
      if (new Date(data.date) > kuwaitToday()) throw new PermitError("تاريخ الإنهاء لا يمكن أن يكون بعد اليوم");
      await endPermit(permitId, session.id, new Date(data.date), data.staysEmployed, data.residencyMoved);
    }
    return NextResponse.json({ success: true });
  } catch (error) { return permitFailed(error); }
}
