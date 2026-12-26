/**
 * POST  — new version (archives previous active)
 * DELETE ?contractId=xxx — delete an archived version
 */
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireRequestSession, assertCompanyAccess } from "@/lib/auth/access";

interface Props { params: Promise<{ licenseId: string }> }

function toDate(v: unknown): Date | null {
  if (!v || typeof v !== "string") return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}

export async function POST(request: NextRequest, { params }: Props) {
  const session = await requireRequestSession(request);
  if (session instanceof NextResponse) return session;
  try {
    const { licenseId } = await params;
    const lic = await prisma.license.findUnique({ where: { id: licenseId }, select: { companyId: true, isMainLicense: true } });
    if (!lic) return NextResponse.json({ success: false, error: "الترخيص غير موجود" }, { status: 404 });
    const ce = assertCompanyAccess(session, lic.companyId);
    if (ce) return ce;
    if (!lic.isMainLicense) return NextResponse.json({ success: false, error: "هذا القسم متاح للترخيص الرئيسي فقط" }, { status: 400 });

    const body = await request.json() as Record<string, unknown>;

    // ── Validate partners sharePercent before touching DB ──────────────────────
    const partners = body.partners as { nameAr: string; nameEn?: string; civilId?: string; sharePercent: number; nationality?: string; partnerCompanyId?: string; isDirector?: boolean }[] | undefined;
    if (Array.isArray(partners)) {
      for (const p of partners) {
        const sp = Number(p.sharePercent ?? 0);
        if (isNaN(sp) || sp < 0 || sp > 100) {
          return NextResponse.json(
            { success: false, error: `نسبة الشريك "${p.nameAr || "؟"}" يجب أن تكون بين 0 و 100` },
            { status: 400 }
          );
        }
      }
    }

    const partnerCompanyIds = [...new Set((partners ?? []).map((p) => p.partnerCompanyId).filter((id): id is string => !!id && id !== "EXTERNAL"))];
    if (partnerCompanyIds.includes(lic.companyId)) return NextResponse.json({ success: false, error: "الشركة ماينفعش تبقى شريك في نفسها" }, { status: 400 });
    const partnerCompanies = new Map((await prisma.company.findMany({ where: { id: { in: partnerCompanyIds } }, select: { id: true, nameAr: true } })).map((c) => [c.id, c.nameAr]));
    if (partnerCompanies.size !== partnerCompanyIds.length) return NextResponse.json({ success: false, error: "الشركة الشريكة مش موجودة في النظام" }, { status: 400 });

    // ── Wrap everything in a transaction so partners failure rolls back ─────────
    const { id: contractId, version: newVer } = await prisma.$transaction(async (tx) => {
      const last = await tx.establishmentContract.findFirst({
        where: { licenseId }, orderBy: { version: "desc" }, select: { version: true },
      });
      const ver = (last?.version ?? 0) + 1;

      await tx.establishmentContract.updateMany({ where: { licenseId, isActive: true }, data: { isActive: false } });

      const contract = await tx.establishmentContract.create({
        data: {
          licenseId,
          version:      ver,
          isActive:     true,
          contractDate: toDate(body.contractDate),
          notes:        body.notes   as string | null ?? null,
          fileUrl:      body.fileUrl as string | null ?? null,
        },
      });

      if (Array.isArray(partners) && partners.length > 0) {
        await tx.contractPartner.createMany({
          data: partners.map((p, i) => ({
            contractId:   contract.id,
            nameAr:       partnerCompanies.get(p.partnerCompanyId ?? "") ?? p.nameAr,
            partnerCompanyId: p.partnerCompanyId || null,
            nameEn:       p.nameEn  ?? null,
            civilId:      p.civilId ?? null,
            sharePercent: Number(p.sharePercent ?? 0),
            nationality:  ["KW", "GCC", "OTHER"].includes(p.nationality ?? "") ? p.nationality! : null,
            isDirector:   p.isDirector ?? false,
            sortOrder:    i,
          })),
        });
      }
      return { id: contract.id, version: ver };
    });

    return NextResponse.json({ success: true, data: { id: contractId, version: newVer } });
  } catch (e) {
    return NextResponse.json({ success: false, error: e instanceof Error ? e.message : "خطأ" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: Props) {
  const session = await requireRequestSession(request);
  if (session instanceof NextResponse) return session;
  try {
    const { licenseId } = await params;
    const contractId = new URL(request.url).searchParams.get("contractId");
    if (!contractId) return NextResponse.json({ success: false, error: "contractId مطلوب" }, { status: 400 });

    const lic = await prisma.license.findUnique({ where: { id: licenseId }, select: { companyId: true, isMainLicense: true } });
    if (!lic) return NextResponse.json({ success: false, error: "الترخيص غير موجود" }, { status: 404 });
    const ce = assertCompanyAccess(session, lic.companyId);
    if (ce) return ce;
    if (!lic.isMainLicense) return NextResponse.json({ success: false, error: "هذا القسم متاح للترخيص الرئيسي فقط" }, { status: 400 });

    const c = await prisma.establishmentContract.findFirst({ where: { id: contractId, licenseId } });
    if (!c) return NextResponse.json({ success: false, error: "العقد غير موجود" }, { status: 404 });
    await prisma.$transaction(async (tx) => {
      await tx.establishmentContract.delete({ where: { id: contractId } });
      if (c.isActive) {
        const replacement = await tx.establishmentContract.findFirst({
          where: { licenseId },
          orderBy: { version: "desc" },
          select: { id: true },
        });
        if (replacement) {
          await tx.establishmentContract.update({
            where: { id: replacement.id },
            data: { isActive: true },
          });
        }
      }
    });
    return NextResponse.json({ success: true });
  } catch (e) {
    return NextResponse.json({ success: false, error: e instanceof Error ? e.message : "خطأ" }, { status: 500 });
  }
}
