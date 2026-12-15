import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { deleteManyFromR2, r2KeyFromUrl } from "@/lib/storage/r2";

export const dynamic = "force-dynamic";

/** Screenshots older than this are deleted from Cloudflare R2; the activity logs themselves stay. */
const KEEP_DAYS = 7;
const BATCH = 1000;
const MAX_BATCHES = 20;

/**
 * Daily cleanup (called by the server cron with the x-cron-secret header):
 * deletes activity screenshots older than 7 days from R2 and clears their link on the logs.
 * Only keys under "screenshots/" are ever deleted.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("x-cron-secret") !== secret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const cutoff = new Date(Date.now() - KEEP_DAYS * 86400_000);
  let files = 0, logs = 0, batches = 0;
  try {
    while (batches < MAX_BATCHES) {
      const rows = await prisma.employeeActivityLog.findMany({
        where: { screenshotUrl: { not: null }, startTime: { lt: cutoff } },
        distinct: ["screenshotUrl"], select: { screenshotUrl: true }, take: BATCH,
      });
      if (rows.length === 0) break;
      const urls = rows.map((r) => r.screenshotUrl!);
      const keys = urls.map(r2KeyFromUrl).filter((k): k is string => !!k && k.startsWith("screenshots/"));
      if (keys.length) files += await deleteManyFromR2(keys);
      // A batch of logs shares one image: clear every log pointing at the deleted files.
      const cleared = await prisma.employeeActivityLog.updateMany({ where: { screenshotUrl: { in: urls } }, data: { screenshotUrl: null } });
      logs += cleared.count;
      batches++;
    }
    return NextResponse.json({ success: true, keepDays: KEEP_DAYS, deletedFiles: files, clearedLogs: logs, more: batches === MAX_BATCHES });
  } catch (error) {
    console.error("Screenshot cleanup failed:", error);
    return NextResponse.json({ success: false, deletedFiles: files, clearedLogs: logs, error: error instanceof Error ? error.message : "cleanup failed" }, { status: 500 });
  }
}
