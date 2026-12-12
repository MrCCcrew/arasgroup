import { redirect } from "next/navigation";
import type { ComponentProps } from "react";
import { Header } from "@/components/layout/header";
import { UserManagement } from "@/components/users/user-management";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { isOwnerOrAdminSession } from "@/lib/auth/access";
import { PERMISSION_DEFINITIONS } from "@/lib/auth/permissions";
import Link from "next/link";
import { accountKind, companyAccountLabel } from "@/lib/users/account-kind";
import { CompanyAccountsList, type CompanyAccountRow } from "@/components/users/company-accounts-list";

/** Accounts created from inside companies and branches, grouped for their own tab. */
async function loadCompanyAccounts(): Promise<CompanyAccountRow[]> {
  const users = await prisma.user.findMany({
    select: {
      id: true, nameAr: true, email: true, isActive: true, accountType: true, createdAt: true,
      isSuperAdmin: true, hasGlobalGroupAccess: true, groupAccess: { select: { id: true } },
      companyAccess: { select: { companyId: true, company: { select: { nameAr: true } } } },
      roles: { select: { companyId: true, role: { select: { name: true } }, company: { select: { nameAr: true } } } },
      branchAccess: { select: { branch: { select: { nameAr: true } } } },
      employee: { select: { companyId: true, company: { select: { nameAr: true } }, branch: { select: { nameAr: true } } } },
    },
    orderBy: { nameAr: "asc" },
  });
  return users.filter((u) => accountKind(u) === "COMPANY").map((u) => {
    const role = u.roles.find((r) => r.companyId);
    return {
      id: u.id, nameAr: u.nameAr, email: u.email, isActive: u.isActive, createdAt: u.createdAt,
      label: companyAccountLabel(u),
      companyId: role?.companyId ?? u.employee?.companyId ?? u.companyAccess[0]?.companyId ?? null,
      companyName: role?.company?.nameAr ?? u.employee?.company?.nameAr ?? u.companyAccess[0]?.company.nameAr ?? "بدون شركة",
      branchName: u.branchAccess[0]?.branch.nameAr ?? u.employee?.branch?.nameAr ?? null,
    };
  });
}

type UserManagementProps = ComponentProps<typeof UserManagement>;
type UsersPageData = [
  UserManagementProps["users"],
  UserManagementProps["roles"],
  UserManagementProps["companies"],
  UserManagementProps["permissions"],
  boolean,
];

async function loadUsersPageData(): Promise<UsersPageData> {
  const fallbackPermissions = PERMISSION_DEFINITIONS.map((permission) => ({
    id: `${permission.module}:${permission.action}:${permission.scope}`,
    module: permission.module,
    action: permission.action,
    scope: permission.scope,
  }));

  try {
    const [users, roles, companies, permissions] = await Promise.all([
      prisma.user.findMany({
        where: { accountType: { notIn: ["DRIVER", "CAR_WASH_WORKER"] } },
        include: {
          roles: {
            include: {
              role: { select: { nameAr: true, name: true } },
              company: { select: { nameAr: true } },
            },
          },
          companyAccess: {
            include: { company: { select: { nameAr: true } } },
          },
          groupAccess: true,
          branchAccess: {
            include: { branch: { select: { nameAr: true } } },
          },
          directPermissions: {
            include: {
              permission: {
                select: {
                  id: true,
                  module: true,
                  action: true,
                  scope: true,
                },
              },
            },
          },
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.role.findMany({
        orderBy: { createdAt: "asc" },
        select: { id: true, name: true, nameAr: true },
      }),
      prisma.company.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: "asc" },
        select: {
          id: true,
          groupId: true,
          nameAr: true,
          type: true,
          group: { select: { id: true, nameAr: true } },
          branches: {
            where: { isActive: true },
            orderBy: { sortOrder: "asc" },
            select: { id: true, nameAr: true, companyId: true },
          },
        },
      }),
      prisma.permission.findMany({
        orderBy: [{ module: "asc" }, { action: "asc" }, { scope: "asc" }],
        select: { id: true, module: true, action: true, scope: true },
      }),
    ]);

    const mergedPermissions = [
      ...permissions,
      ...fallbackPermissions.filter(
        (fallback) =>
          !permissions.some(
            (entry) =>
              entry.module === fallback.module &&
              entry.action === fallback.action &&
              entry.scope === fallback.scope,
          ),
      ),
    ];

    return [users, roles, companies, mergedPermissions, true];
  } catch (error) {
    console.error("Users page fallback query:", error);

    const [users, roles, companies] = await Promise.all([
      prisma.user.findMany({
        where: { accountType: { notIn: ["DRIVER", "CAR_WASH_WORKER"] } },
        include: {
          roles: {
            include: {
              role: { select: { nameAr: true, name: true } },
              company: { select: { nameAr: true } },
            },
          },
          companyAccess: {
            include: { company: { select: { nameAr: true } } },
          },
          groupAccess: true,
          branchAccess: {
            include: { branch: { select: { nameAr: true } } },
          },
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.role.findMany({
        orderBy: { createdAt: "asc" },
        select: { id: true, name: true, nameAr: true },
      }),
      prisma.company.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: "asc" },
        select: {
          id: true,
          groupId: true,
          nameAr: true,
          type: true,
          group: { select: { id: true, nameAr: true } },
          branches: {
            where: { isActive: true },
            orderBy: { sortOrder: "asc" },
            select: { id: true, nameAr: true, companyId: true },
          },
        },
      }),
    ]);

    return [
      users.map((user) => ({ ...user, directPermissions: [] as Array<{
        permissionId: string;
        companyId?: string | null;
        branchId?: string | null;
        scopeKey: string;
        isAllowed: boolean;
        permission: {
          id: string;
          module: string;
          action: string;
          scope: string;
        };
      }> })),
      roles,
      companies,
      fallbackPermissions,
      false,
    ];
  }
}

export default async function UsersPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!isOwnerOrAdminSession(session)) redirect("/dashboard");

  const view = (await searchParams).view === "companies" ? "companies" : "management";
  const [allUsers, roles, companies, permissions, granularPermissionsEnabled] = await loadUsersPageData();
  // Group management staff only; company and branch accounts have their own tab.
  // The query returns accountType and role names even though the component type does not list them.
  const users = allUsers.filter((u) => accountKind(u as unknown as Parameters<typeof accountKind>[0]) === "MANAGEMENT");
  const companyAccounts = await loadCompanyAccounts();
  // Company accounts that are ordinary dashboard users (not portal accounts) get the same
  // permission editor as management staff, inside the companies tab.
  const companyUsers = allUsers.filter((u) => {
    const k = u as unknown as Parameters<typeof accountKind>[0];
    return k.accountType === "ADMIN" && accountKind(k) === "COMPANY";
  });
  const tab = (active: boolean) => active ? "rounded-full bg-primary px-4 py-2 text-sm font-bold text-primary-foreground" : "rounded-full border px-4 py-2 text-sm";

  return (
    <div>
      <Header
        title="إدارة المستخدمين"
        subtitle="إنشاء المستخدمين، تقييد الوصول، وإدارة كلمات المرور والصلاحيات المباشرة."
      />
      <div className="page-container space-y-4">
        <nav className="flex flex-wrap gap-2" aria-label="نوع الحسابات">
          <Link href="/dashboard/users" className={tab(view === "management")} aria-current={view === "management" ? "page" : undefined}>إدارة المجموعة ({users.length})</Link>
          <Link href="/dashboard/users?view=companies" className={tab(view === "companies")} aria-current={view === "companies" ? "page" : undefined}>حسابات الشركات والفروع ({companyAccounts.length})</Link>
        </nav>
        {view === "companies" ? (
          <>
            <CompanyAccountsList rows={companyAccounts} editableIds={companyUsers.map((u) => u.id)} />
            {companyUsers.length > 0 && (
              <section className="space-y-2">
                <h2 className="text-base font-bold">صلاحيات حسابات الشركات ({companyUsers.length})</h2>
                <p className="text-sm text-muted-foreground">
                  حسابات المستخدمين المربوطين بشركة واحدة: من هنا تعدّل أدوارهم وصلاحياتهم المباشرة والشركة والفرع وكلمة المرور.
                </p>
                <UserManagement
                  users={companyUsers}
                  roles={roles}
                  companies={companies}
                  permissions={permissions}
                  canManagePasswords
                  granularPermissionsEnabled={granularPermissionsEnabled}
                  hideCreate
                />
              </section>
            )}
          </>
        ) : <UserManagement
          users={users}
          roles={roles}
          companies={companies}
          permissions={permissions}
          canManagePasswords
          granularPermissionsEnabled={granularPermissionsEnabled}
        />}
      </div>
    </div>
  );
}
