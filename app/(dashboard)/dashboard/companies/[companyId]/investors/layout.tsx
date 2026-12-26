import { redirect } from "next/navigation";

/** Closed section: its old screens lead to the read-only archive. */
export default async function ClosedSectionLayout({ params }: { children: React.ReactNode; params: Promise<{ companyId: string }> }) {
  redirect(`/dashboard/companies/${(await params).companyId}/reports/managers-archive`);
}
