import type { ReactNode } from "react";
import { ShellAccountDocument } from "@/generated/graphql/account";
import { ShellDocument } from "@/generated/graphql/staff";
import { mockEnabled } from "@/mocks/api";
import { requireStaff, runOperation } from "@/platform/pages";
import { AppShell } from "@/ui/app-shell";
import { GraphQLProvider } from "@/ui/data/client";
import { ShellProvider } from "@/ui/data/shell";
import { staffMenu } from "@/ui/menu";
import { ToastProvider } from "@/ui/toast";

/**
 * Frame of every page of a company. `me` is loaded once here; useCan reads the permissions from it.
 * Cost: two operations per page load, `Shell` and `ShellAccount`.
 */
export default async function CompanyLayout({ children, params }: { children: ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await requireStaff(slug);
  const [shell, account] = await Promise.all([
    runOperation(context, ShellDocument, {}),
    runOperation(context, ShellAccountDocument, {}, { surface: "account" }),
  ]);
  const permissions = shell.me.role.permissions.map((entry) => entry.permission);
  const has = new Set(permissions);
  const companies = account.account.memberships
    .filter((membership) => membership.status === "ACTIVE")
    .map((membership) => ({ slug: membership.tenantSlug, name: membership.tenantName }));

  return (
    <ShellProvider value={{ slug, tenantStatus: shell.tenant.status, permissions, mock: mockEnabled() }}>
      <GraphQLProvider slug={slug}>
        <ToastProvider>
          <AppShell
            menu={staffMenu(slug, (permission) => has.has(permission))}
            tenant={{ name: shell.tenant.legalName, slug: shell.tenant.slug, status: shell.tenant.status }}
            member={{ name: shell.me.name, email: shell.me.email }}
            companies={companies}
          >
            {children}
          </AppShell>
        </ToastProvider>
      </GraphQLProvider>
    </ShellProvider>
  );
}
