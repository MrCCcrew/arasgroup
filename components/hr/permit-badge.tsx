import { permitDaysLeft } from "@/lib/hr/temporary-permit-dates";

/** Marks a temporary-permit worker beside their name, in red once the permit is over. */
export function PermitBadge({ permit, locale }: { permit?: { endDate: string | Date }; locale: "ar" | "en" }) {
  if (!permit) return null;
  const end = new Date(permit.endDate); const over = permitDaysLeft(end) < 0; const date = end.toISOString().slice(0, 10);
  const text = locale === "en" ? (over ? `Temporary permit expired ${date}` : `Temporary permit until ${date}`) : over ? `إذن مؤقت انتهى ${date}` : `إذن مؤقت لحد ${date}`;
  return <span className={`mt-1 block w-fit whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-normal ${over ? "bg-red-100 text-red-800" : "bg-violet-100 text-violet-800"}`}>{text}</span>;
}
