import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { assertPermission, requireRequestSession } from "@/lib/auth/access";

export async function GET(request: NextRequest) {
  const session = await requireRequestSession(request);
  if (session instanceof NextResponse) return session;
  const permissionError = assertPermission(session, "AUDIT_LOGS", "VIEW");
  if (permissionError) return permissionError;
  try {
    const { searchParams } = request.nextUrl;
    const userId = searchParams.get("userId");
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");

    if (!userId) {
      return NextResponse.json(
        { success: false, error: "userId مطلوب" },
        { status: 400 }
      );
    }

    // Days are Kuwait days (UTC+3), so a day runs from 00:00 to 23:59 local time.
    const where: any = { userId };
    if (startDate || endDate) {
      where.startTime = {};
      if (startDate) where.startTime.gte = new Date(`${startDate}T00:00:00+03:00`);
      if (endDate) where.startTime.lte = new Date(`${endDate}T23:59:59.999+03:00`);
    }

    // Get all logs for the period
    const logs = await prisma.employeeActivityLog.findMany({
      where,
      select: {
        activityType: true,
        applicationName: true,
        url: true,
        durationSeconds: true,
        isIdle: true,
        startTime: true,
        endTime: true,
      },
    });

    // The "device not in use" record (unattended for 2h+) is reported on its own, not as idle time.
    const AWAY_APP = "الجهاز غير مستخدم";
    const awaySeconds = logs.filter((l) => l.applicationName === AWAY_APP).reduce((t, l) => t + (l.durationSeconds || 0), 0);
    const awayPeriods = logs.filter((l) => l.applicationName === AWAY_APP).map((l) => ({ start: l.startTime.toISOString(), end: (l.endTime ?? l.startTime).toISOString(), seconds: l.durationSeconds || 0 }));
    logs.splice(0, logs.length, ...logs.filter((l) => l.applicationName !== AWAY_APP));

    // Calculate stats
    const totalLogs = logs.length;
    const totalActiveSeconds = logs
      .filter((log) => !log.isIdle && log.durationSeconds)
      .reduce((sum, log) => sum + (log.durationSeconds || 0), 0);
    const totalIdleSeconds = logs
      .filter((log) => log.isIdle && log.durationSeconds)
      .reduce((sum, log) => sum + (log.durationSeconds || 0), 0);

    // Top applications
    const appUsage: Record<string, number> = {};
    logs.forEach((log) => {
      if (log.applicationName && log.durationSeconds && !log.isIdle) {
        appUsage[log.applicationName] = (appUsage[log.applicationName] || 0) + log.durationSeconds;
      }
    });
    const topApplications = Object.entries(appUsage)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 10)
      .map(([name, seconds]) => ({ name, seconds }));

    // Top websites
    const websiteUsage: Record<string, number> = {};
    logs.forEach((log) => {
      if (log.url && log.durationSeconds && !log.isIdle) {
        try {
          const hostname = new URL(log.url).hostname;
          websiteUsage[hostname] = (websiteUsage[hostname] || 0) + log.durationSeconds;
        } catch {
          // Invalid URL, skip
        }
      }
    });
    const topWebsites = Object.entries(websiteUsage)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 10)
      .map(([name, seconds]) => ({ name, seconds }));

    // Activity by type
    const activityByType: Record<string, number> = {};
    logs.forEach((log) => {
      const type = log.activityType;
      activityByType[type] = (activityByType[type] || 0) + 1;
    });

    // Activity by Kuwait hour and by day (active vs idle seconds), first and last activity.
    const kuwait = (d: Date) => new Date(d.getTime() + 3 * 3600_000);
    const activityByHour: Record<number, number> = {};
    const idleByHour: Record<number, number> = {};
    const byDay: Record<string, { active: number; idle: number; first: string; last: string }> = {};
    let first: Date | null = null, last: Date | null = null;
    logs.forEach((log) => {
      const k = kuwait(new Date(log.startTime));
      const hour = k.getUTCHours();
      const day = k.toISOString().slice(0, 10);
      const secs = log.durationSeconds || 0;
      if (log.isIdle) idleByHour[hour] = (idleByHour[hour] || 0) + secs;
      else activityByHour[hour] = (activityByHour[hour] || 0) + secs;
      const d = (byDay[day] ||= { active: 0, idle: 0, first: log.startTime.toISOString(), last: log.startTime.toISOString() });
      if (log.isIdle) d.idle += secs; else d.active += secs;
      if (log.startTime.toISOString() < d.first) d.first = log.startTime.toISOString();
      const end = (log.endTime ?? log.startTime).toISOString();
      if (end > d.last) d.last = end;
      if (!first || log.startTime < first) first = log.startTime;
      const e = log.endTime ?? log.startTime;
      if (!last || e > last) last = e;
    });
    const screenshotCount = (await prisma.employeeActivityLog.groupBy({ by: ["screenshotUrl"], where: { ...where, screenshotUrl: { not: null } } })).length;

    return NextResponse.json({
      success: true,
      data: {
        totalLogs,
        totalActiveSeconds,
        totalIdleSeconds,
        totalActiveTime: formatDuration(totalActiveSeconds),
        totalIdleTime: formatDuration(totalIdleSeconds),
        productivityPercentage:
          totalActiveSeconds + totalIdleSeconds > 0
            ? Math.round((totalActiveSeconds / (totalActiveSeconds + totalIdleSeconds)) * 100)
            : 0,
        topApplications,
        topWebsites,
        activityByType,
        activityByHour: Array.from({ length: 24 }, (_, hour) => ({ hour, seconds: activityByHour[hour] || 0, idleSeconds: idleByHour[hour] || 0 })),
        byDay: Object.entries(byDay).sort(([a], [b]) => a.localeCompare(b)).map(([day, v]) => ({ day, ...v })),
        firstActivity: first ? (first as Date).toISOString() : null,
        lastActivity: last ? (last as Date).toISOString() : null,
        screenshotCount,
        awaySeconds,
        awayTime: formatDuration(awaySeconds),
        awayPeriods,
      },
    });
  } catch (error) {
    console.error("Activity stats error:", error);
    return NextResponse.json(
      { success: false, error: "فشل في حساب الإحصائيات" },
      { status: 500 }
    );
  }
}

function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;

  if (hours > 0) {
    return `${hours}س ${minutes}د`;
  } else if (minutes > 0) {
    return `${minutes}د ${secs}ث`;
  } else {
    return `${secs}ث`;
  }
}
