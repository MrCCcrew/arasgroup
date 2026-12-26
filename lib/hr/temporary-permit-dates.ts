/** Dates of a temporary work permit. Whole calendar days, shared by the server and the form. */
export const PERMIT_MONTHS = [1, 3, 6, 12] as const;
const DAY = 86400000;

/** Last valid day: one month from 1 January is 31 January, and from 31 January the end of February. */
export function permitEndDate(start: Date, months: number): Date {
  const year = start.getUTCFullYear(); const month = start.getUTCMonth() + months; const day = start.getUTCDate();
  const lastOfMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return day > lastOfMonth ? new Date(Date.UTC(year, month, lastOfMonth)) : new Date(Date.UTC(year, month, day - 1));
}

/** Today in Kuwait, as a calendar day. */
export const kuwaitToday = () => new Date(new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10));

/** Days left including none on the last day itself; negative once it is over. */
export const permitDaysLeft = (end: Date, today = kuwaitToday()) => Math.round((Date.parse(end.toISOString().slice(0, 10)) - today.getTime()) / DAY);

/** A one-month permit would always be "expiring" with a month's notice, so it gets ten days. */
export const permitAlertDays = (months: number) => (months <= 1 ? 10 : 30);

export type PermitStatus = "ENDED" | "EXPIRED" | "EXPIRING" | "UPCOMING" | "ACTIVE";
export function permitStatus(permit: { startDate: Date; endDate: Date; durationMonths: number; endedAt: Date | null }, today = kuwaitToday()): PermitStatus {
  if (permit.endedAt) return "ENDED";
  const left = permitDaysLeft(permit.endDate, today);
  if (left < 0) return "EXPIRED";
  if (permit.startDate > today) return "UPCOMING";
  return left <= permitAlertDays(permit.durationMonths) ? "EXPIRING" : "ACTIVE";
}
