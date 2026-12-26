import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { assertCompanyAccess, requireRequestSession } from "@/lib/auth/access";
import { companyIndemnity, IndemnityError } from "@/lib/hr/end-of-service";
import { z } from "zod";
import { createJournalEntry } from "@/lib/accounting/journal-engine";
import type { JournalEntryType } from "@prisma/client";

export async function GET(request: NextRequest) {
  const session = await requireRequestSession(request);
  if (session instanceof NextResponse) return session;
  const { searchParams } = new URL(request.url);
  const companyId = searchParams.get("companyId");
  if (!companyId) return NextResponse.json({ success: false, error: "companyId مطلوب" }, { status: 400 });
  const companyAccessError = assertCompanyAccess(session, companyId);
  if (companyAccessError) return companyAccessError;

  const records = await prisma.endOfServiceCalc.findMany({
    where: { companyId },
    include: { employee: { select: { nameAr: true, employeeNumber: true } } },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json({ success: true, data: records });
}

const createSchema = z.object({
  companyId: z.string(),
  employeeId: z.string(),
  terminationType: z.enum(["RESIGNATION", "TERMINATION", "RETIREMENT", "DEATH"]),
  lastWorkingDay: z.string().transform((s) => new Date(s)),
  notes: z.string().optional(),
  // Accounting
  action: z.enum(["CALCULATE", "ACCRUE", "PAY"]).default("CALCULATE"),
  paymentMethod: z.enum(["CASH", "BANK"]).optional(),
  bankAccountId: z.string().optional(),
});

export async function POST(request: NextRequest) {
  const session = await requireRequestSession(request);
  if (session instanceof NextResponse) return session;
  try {
    const userId = session.id;
    const parsed = createSchema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ success: false, error: parsed.error.errors[0].message }, { status: 400 });

    const data = parsed.data;
    const companyAccessError = assertCompanyAccess(session, data.companyId);
    if (companyAccessError) return companyAccessError;

    const employee = await prisma.employee.findFirst({
      where: { id: data.employeeId, isDeleted: false },
      include: { transfers: { orderBy: [{ date: "asc" }, { createdAt: "asc" }] } },
    });
    if (!employee) return NextResponse.json({ success: false, error: "الموظف غير موجود" }, { status: 404 });

    const calc = companyIndemnity(employee, data.companyId, data.lastWorkingDay, data.terminationType);

    const record = await prisma.endOfServiceCalc.create({
      data: {
        companyId: data.companyId,
        employeeId: data.employeeId,
        terminationType: data.terminationType,
        joinDate: calc.from,
        lastWorkingDay: calc.to,
        serviceYears: calc.serviceYears,
        serviceDays: calc.serviceDays,
        dailyWage: calc.dailyWage,
        grossIndemnity: calc.grossIndemnity,
        deductionPct: calc.deductionPct,
        netIndemnity: calc.netIndemnity,
        status: data.action === "CALCULATE" ? "CALCULATED" : data.action === "ACCRUE" ? "ACCRUED" : "PAID",
        notes: [data.notes, calc.note].filter(Boolean).join(" — ") || undefined,
        paidDate: data.action === "PAY" ? new Date() : undefined,
        createdById: userId,
      },
    });

    // Create journal entry if ACCRUE or PAY
    if (data.action !== "CALCULATE") {
      const accounts = await prisma.chartOfAccount.findMany({
        where: {
          companyId: data.companyId,
          isActive: true,
          isHeader: false,
          OR: [
            { code: { startsWith: "5" } }, // expenses
            { code: { startsWith: "2" } }, // liabilities
            { code: { startsWith: "1001" } }, // cash
            { code: { startsWith: "1010" } }, // bank
          ],
        },
      });

      const expenseAcc = accounts.find((a) => a.nameAr.includes("مكافأة") || (a.code.startsWith("5") && a.nameAr.includes("رواتب")));
      const liabilityAcc = accounts.find((a) => a.nameAr.includes("مستحقات") && a.code.startsWith("2"));
      const cashAcc = accounts.find((a) => a.code === "1001" || (a.code.startsWith("1001")));
      const bankAcc = data.bankAccountId
        ? await prisma.bankAccount.findFirst({ where: { id: data.bankAccountId }, include: { chartAccount: true } })
        : null;

      if (data.action === "ACCRUE" && expenseAcc && liabilityAcc) {
        const je = await createJournalEntry({
          companyId: data.companyId,
          createdById: userId,
          date: calc.to,
          descriptionAr: `مكافأة نهاية خدمة — ${employee.nameAr}`,
          type: "EXPENSE" as JournalEntryType,
          refModule: "END_OF_SERVICE",
          refId: record.id,
          isAutomatic: true,
          lines: [
            { accountId: expenseAcc.id, debit: calc.netIndemnity, credit: 0, descriptionAr: "مكافأة نهاية خدمة" },
            { accountId: liabilityAcc.id, debit: 0, credit: calc.netIndemnity, descriptionAr: `مستحقات — ${employee.nameAr}` },
          ],
        });
        await prisma.endOfServiceCalc.update({ where: { id: record.id }, data: { journalEntryId: je.id } });
      } else if (data.action === "PAY") {
        const crAccountId = bankAcc?.chartAccount?.id ?? cashAcc?.id;
        if (expenseAcc && crAccountId) {
          const je = await createJournalEntry({
            companyId: data.companyId,
            createdById: userId,
            date: new Date(),
            descriptionAr: `صرف مكافأة نهاية خدمة — ${employee.nameAr}`,
            type: "PAYMENT" as JournalEntryType,
            refModule: "END_OF_SERVICE",
            refId: record.id,
            isAutomatic: true,
            lines: [
              { accountId: expenseAcc.id, debit: calc.netIndemnity, credit: 0, descriptionAr: "مكافأة نهاية خدمة" },
              { accountId: crAccountId, debit: 0, credit: calc.netIndemnity, descriptionAr: `صرف لـ ${employee.nameAr}` },
            ],
          });
          await prisma.endOfServiceCalc.update({ where: { id: record.id }, data: { journalEntryId: je.id } });
        }
      }
    }

    return NextResponse.json({ success: true, data: record }, { status: 201 });
  } catch (error) {
    if (error instanceof IndemnityError) return NextResponse.json({ success: false, error: error.message }, { status: 400 });
    const msg = error instanceof Error ? error.message : "فشل في الحفظ";
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
