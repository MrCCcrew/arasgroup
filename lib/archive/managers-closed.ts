/** The managers/investors section is a read-only archive: its records stay, nothing new is recorded. */
export const MANAGERS_CLOSED = "قسم المسؤولون والمديرون اتقفل وبقى أرشيف للقراءة فقط";
const CLOSED_PATHS = ["/api/investors", "/api/managers", "/api/import-export/investors"];
export function isClosedManagersWrite(method: string, pathname: string) {
  return !["GET", "HEAD", "OPTIONS"].includes(method) && CLOSED_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}
