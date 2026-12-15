import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { uploadToR2 } from "@/lib/storage/r2";
import { assertPermission, isOwnerOrAdminSession, requireRequestSession } from "@/lib/auth/access";

/** A device unused this long stops sending logs/screenshots into the record. */
const AWAY_AFTER_SECONDS = 2 * 3600;
/** applicationName of the single record that covers an unattended period. */
const AWAY_APP = "الجهاز غير مستخدم";

// Schema for activity log from desktop app
const activityLogSchema = z.object({
  userId: z.string().min(1),
  activityType: z.enum(["WINDOW_CHANGE", "WEBSITE_VISIT", "APPLICATION_USE", "IDLE", "ACTIVE"]),
  windowTitle: z.string().optional().nullable(),
  applicationName: z.string().optional().nullable(),
  url: z.string().optional().nullable(),
  startTime: z.string(), // ISO date string
  endTime: z.string().optional().nullable(), // ISO date string
  durationSeconds: z.number().optional().nullable(),
  isIdle: z.boolean().default(false),
  deviceName: z.string().optional().nullable(),
  ipAddress: z.string().optional().nullable(),
  authToken: z.string().min(1), // Desktop app authentication token
});

const screenshotSchema = z.object({
  timestamp: z.string(),
  image: z.string(), // base64
});

const batchLogsSchema = z.object({
  logs: z.array(activityLogSchema),
  screenshot: screenshotSchema.optional(),
});

// POST - Desktop App sends activity logs
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    // Handle both single log and batch logs
    const isBatch = Array.isArray(body.logs);

    let logsToCreate: z.infer<typeof activityLogSchema>[];
    let screenshot: z.infer<typeof screenshotSchema> | null = null;

    if (isBatch) {
      const parsed = batchLogsSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { success: false, error: "بيانات غير صالحة", details: parsed.error.errors },
          { status: 400 }
        );
      }
      logsToCreate = parsed.data.logs;
      screenshot = parsed.data.screenshot || null;
    } else {
      const parsed = activityLogSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { success: false, error: "بيانات غير صالحة", details: parsed.error.errors },
          { status: 400 }
        );
      }
      logsToCreate = [parsed.data];
    }

    // Verify auth token for the first log (all should have same user)
    const firstLog = logsToCreate[0];
    const user = await prisma.user.findUnique({
      where: { id: firstLog.userId },
      select: { id: true, isActive: true },
    });

    if (!user || !user.isActive) {
      return NextResponse.json(
        { success: false, error: "مستخدم غير موجود أو غير نشط" },
        { status: 401 }
      );
    }

    // TODO: Verify authToken matches user's desktop app token
    // For now, we'll accept any valid userId

    // ── Unattended device: after 2 hours without use, stop storing logs and screenshots and
    // keep one "device not in use" record that grows until someone uses the device again.
    // Agents from v1.1 send idleSeconds (time since the last keyboard/mouse input). Older agents
    // don't: for them, two hours with no window change at all (only the per-minute screenshot)
    // counts as unattended.
    const now = new Date();
    const reportedIdle = typeof body.idleSeconds === "number" && Number.isFinite(body.idleSeconds) ? body.idleSeconds : null;
    let awaySince: Date | null = null;
    let awayReason = "";
    if (reportedIdle !== null) {
      if (reportedIdle >= AWAY_AFTER_SECONDS) { awaySince = new Date(now.getTime() - reportedIdle * 1000); awayReason = "مفيش استخدام للكيبورد أو الماوس"; }
    } else if (logsToCreate.every((l) => l.activityType === "ACTIVE" && !l.durationSeconds)) {
      const lastReal = await prisma.employeeActivityLog.findFirst({
        where: { userId: firstLog.userId, OR: [{ activityType: { not: "ACTIVE" } }, { durationSeconds: { gt: 0 } }], NOT: { applicationName: AWAY_APP } },
        orderBy: { startTime: "desc" }, select: { startTime: true, endTime: true },
      });
      const lastSeen = lastReal ? (lastReal.endTime ?? lastReal.startTime) : null;
      if (lastSeen && now.getTime() - lastSeen.getTime() >= AWAY_AFTER_SECONDS * 1000) { awaySince = lastSeen; awayReason = "مفيش أي تغيير في النوافذ"; }
    }
    if (awaySince) {
      const open = await prisma.employeeActivityLog.findFirst({
        where: { userId: firstLog.userId, applicationName: AWAY_APP, endTime: { gte: new Date(now.getTime() - 20 * 60_000) } },
        orderBy: { startTime: "desc" }, select: { id: true, startTime: true },
      });
      if (open) {
        await prisma.employeeActivityLog.update({ where: { id: open.id }, data: { endTime: now, durationSeconds: Math.round((now.getTime() - open.startTime.getTime()) / 1000) } });
      } else {
        await prisma.employeeActivityLog.create({ data: {
          userId: firstLog.userId, activityType: "IDLE", isIdle: true, applicationName: AWAY_APP,
          windowTitle: `الجهاز مش مستخدم — ${awayReason} من أكتر من ساعتين`,
          startTime: awaySince, endTime: now, durationSeconds: Math.round((now.getTime() - awaySince.getTime()) / 1000),
          deviceName: firstLog.deviceName || null, ipAddress: firstLog.ipAddress || null,
        } });
      }
      return NextResponse.json({ success: true, away: true, message: "الجهاز مش مستخدم — اللقطات والسجلات متوقفة", count: 0, screenshotUploaded: false });
    }

    // Upload screenshot to R2 if provided
    let screenshotUrl: string | null = null;
    if (screenshot) {
      try {
        // Convert base64 to buffer
        const imageBuffer = Buffer.from(screenshot.image, "base64");
        const fileName = `screenshots/${firstLog.userId}/${Date.now()}.jpg`;

        // Upload to R2
        screenshotUrl = await uploadToR2(fileName, imageBuffer, "image/jpeg");

        console.log("Screenshot uploaded:", screenshotUrl);
      } catch (error) {
        console.error("Failed to upload screenshot:", error);
        // Continue without screenshot if upload fails
      }
    }

    // Create activity logs
    const created = await prisma.employeeActivityLog.createMany({
      data: logsToCreate.map((log) => ({
        userId: log.userId,
        activityType: log.activityType,
        windowTitle: log.windowTitle || null,
        applicationName: log.applicationName || null,
        url: log.url || null,
        startTime: new Date(log.startTime),
        endTime: log.endTime ? new Date(log.endTime) : null,
        durationSeconds: log.durationSeconds || null,
        isIdle: log.isIdle,
        deviceName: log.deviceName || null,
        ipAddress: log.ipAddress || null,
        screenshotUrl: screenshotUrl, // Add screenshot URL to all logs in this batch
      })),
    });

    return NextResponse.json({
      success: true,
      message: `تم حفظ ${created.count} سجل نشاط`,
      count: created.count,
      screenshotUploaded: !!screenshotUrl,
    });
  } catch (error) {
    console.error("Activity log error:", error);
    return NextResponse.json(
      { success: false, error: "فشل في حفظ سجل النشاط" },
      { status: 500 }
    );
  }
}

// GET - Fetch activity logs for dashboard, a page at a time.
// Dates are Kuwait days (from/to as YYYY-MM-DD) or exact moments (fromTime/toTime as ISO).
// screenshots=1 returns one row per screenshot (a batch of logs shares the same image).
export async function GET(request: NextRequest) {
  const session = await requireRequestSession(request);
  if (session instanceof NextResponse) return session;
  const permissionError = assertPermission(session, "AUDIT_LOGS", "VIEW");
  if (permissionError) return permissionError;
  try {
    const q = request.nextUrl.searchParams;
    const page = Math.max(1, parseInt(q.get("page") || "1") || 1);
    const pageSize = Math.min(200, Math.max(10, parseInt(q.get("pageSize") || q.get("limit") || "50") || 50));
    const where = activityWhere(q);
    const screenshotsOnly = q.get("screenshots") === "1";

    if (screenshotsOnly) {
      const shotWhere = { ...where, screenshotUrl: { not: null } };
      const [rows, distinct] = await Promise.all([
        prisma.employeeActivityLog.findMany({
          where: shotWhere, distinct: ["screenshotUrl"], orderBy: { startTime: "desc" },
          skip: (page - 1) * pageSize, take: pageSize,
          select: { id: true, screenshotUrl: true, startTime: true, applicationName: true, windowTitle: true, url: true, isIdle: true, deviceName: true },
        }),
        prisma.employeeActivityLog.groupBy({ by: ["screenshotUrl"], where: shotWhere }),
      ]);
      return NextResponse.json({ success: true, total: distinct.length, page, pageSize, data: rows.map((r) => ({ ...r, startTime: r.startTime.toISOString() })) });
    }

    const [logs, total] = await Promise.all([
      prisma.employeeActivityLog.findMany({
        where,
        include: { user: { select: { id: true, nameAr: true, nameEn: true, email: true } } },
        orderBy: { startTime: "desc" },
        skip: (page - 1) * pageSize, take: pageSize,
      }),
      prisma.employeeActivityLog.count({ where }),
    ]);
    return NextResponse.json({
      success: true, total, page, pageSize,
      data: logs.map((log) => ({ ...log, startTime: log.startTime.toISOString(), endTime: log.endTime?.toISOString() || null, createdAt: log.createdAt.toISOString() })),
    });
  } catch (error) {
    console.error("Fetch activity logs error:", error);
    return NextResponse.json({ success: false, error: "فشل في جلب سجلات النشاط" }, { status: 500 });
  }
}

/** Filters shared by the log list (and screenshots): user, Kuwait-day range or exact moments, type, app, site, text, idle. */
function activityWhere(q: URLSearchParams): Prisma.EmployeeActivityLogWhereInput {
  const where: Prisma.EmployeeActivityLogWhereInput = {};
  const userId = q.get("userId"); if (userId) where.userId = userId;
  const from = q.get("fromTime") ? new Date(q.get("fromTime")!) : q.get("startDate") ? new Date(`${q.get("startDate")}T00:00:00+03:00`) : null;
  const to = q.get("toTime") ? new Date(q.get("toTime")!) : q.get("endDate") ? new Date(`${q.get("endDate")}T23:59:59.999+03:00`) : null;
  if (from || to) where.startTime = { ...(from && !isNaN(+from) ? { gte: from } : {}), ...(to && !isNaN(+to) ? { lte: to } : {}) };
  const type = q.get("activityType"); if (type) where.activityType = type as Prisma.EmployeeActivityLogWhereInput["activityType"];
  const app = q.get("app"); if (app) where.applicationName = app;
  const site = q.get("site"); if (site) where.url = { contains: site };
  const idle = q.get("idle"); if (idle === "1") where.isIdle = true; else if (idle === "0") where.isIdle = false;
  const text = q.get("q")?.trim();
  if (text) where.OR = [{ windowTitle: { contains: text } }, { applicationName: { contains: text } }, { url: { contains: text } }];
  return where;
}

// DELETE - Delete activity logs (Admin only)
export async function DELETE(request: NextRequest) {
  const session = await requireRequestSession(request);
  if (session instanceof NextResponse) return session;
  // Activity records are sensitive. The UI is only shown to audit viewers,
  // but destructive cleanup is limited to the group owner or system admin.
  if (!isOwnerOrAdminSession(session)) {
    return NextResponse.json({ success: false, error: "ليس لديك صلاحية حذف سجلات النشاط" }, { status: 403 });
  }
  try {
    const { searchParams } = request.nextUrl;
    const logIds = searchParams.get("ids")?.split(",") || [];

    if (logIds.length === 0) {
      return NextResponse.json(
        { success: false, error: "لم يتم تحديد سجلات للحذف" },
        { status: 400 }
      );
    }

    // Fetch logs to get screenshot URLs before deletion
    const logs = await prisma.employeeActivityLog.findMany({
      where: { id: { in: logIds } },
      select: { id: true, screenshotUrl: true },
    });

    // Delete screenshots from R2
    const { deleteFromR2 } = await import("@/lib/storage/r2");
    const deletePromises = logs
      .filter((log) => log.screenshotUrl)
      .map(async (log) => {
        try {
          // Extract key from URL (format: https://pub-xxx.r2.dev/screenshots/userId/timestamp.jpg)
          const url = new URL(log.screenshotUrl!);
          const key = url.pathname.substring(1); // Remove leading slash
          await deleteFromR2(key);
          console.log(`Deleted screenshot: ${key}`);
        } catch (error) {
          console.error(`Failed to delete screenshot for log ${log.id}:`, error);
        }
      });

    await Promise.all(deletePromises);

    // Delete logs from database
    const deleted = await prisma.employeeActivityLog.deleteMany({
      where: { id: { in: logIds } },
    });

    return NextResponse.json({
      success: true,
      message: `تم حذف ${deleted.count} سجل`,
      count: deleted.count,
    });
  } catch (error) {
    console.error("Delete activity logs error:", error);
    return NextResponse.json(
      { success: false, error: "فشل في حذف السجلات" },
      { status: 500 }
    );
  }
}
