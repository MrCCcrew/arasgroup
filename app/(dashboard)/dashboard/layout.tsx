import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { RETAIL_ACTIVITY_TYPES } from "@/lib/retail/activity";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { SidebarMount } from "@/components/layout/sidebar-mount";
import { FocusFromUrl } from "@/components/layout/focus-from-url";
import { SidebarProvider } from "@/components/layout/sidebar-context";

export default async function DashboardRootLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.accountType === "OWNER_MANAGED_PARTNER") redirect("/partner");

  const companies = await prisma.company.findMany({
    where: {
      isActive: true,
      ...(session.isSuperAdmin ? {} : { id: { in: session.companyAccess } }),
    },
    select: { id: true, nameAr: true, nameEn: true, type: true },
    orderBy: { sortOrder: "asc" },
  });
  // Companies whose retail work runs in branches (e.g. salons and tailors inside a trading company).
  const retailBranchCompanies = new Set((await prisma.branch.findMany({
    where: { companyId: { in: companies.map((c) => c.id) }, isActive: true, activityType: { in: [...RETAIL_ACTIVITY_TYPES] } },
    select: { companyId: true }, distinct: ["companyId"],
  })).map((b) => b.companyId));
  const navCompanies = companies.map((c) => ({ ...c, hasRetailBranches: retailBranchCompanies.has(c.id) }));

  return (
    <SidebarProvider>
      <div className="min-h-screen bg-background">
        <SidebarMount session={session} userName={session.nameAr ?? session.email} companies={navCompanies} />
        <main className="dashboard-main min-h-screen">
          {children}
          <Suspense fallback={null}>
            <FocusFromUrl />
          </Suspense>
        </main>
      </div>
    </SidebarProvider>
  );
}
