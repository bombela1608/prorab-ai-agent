import type { ReactNode } from "react";
import { ShellAccountDocument } from "@/generated/graphql/account";
import { InboxWaitingCountDocument, ShellDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { AppShell } from "@/ui/app-shell";
import { GraphQLProvider } from "@/ui/data/client";
import { ShellProvider } from "@/ui/data/shell";
import { staffMenu } from "@/ui/menu";
import { ToastProvider } from "@/ui/toast";
import { notificationSettingsHref } from "./me/notifications/notification-paths";
import { ShellNotifications } from "./shell-notifications";

/** Who may read the inbox, as the operations of PILOT-B1 require. */
const INBOX_PERMISSION = "conversation.read";
/** Who answers customers, and so hears of conversations that wait (PILOT-F9). */
const REPLY_PERMISSION = "conversation.reply";

/**
 * Frame of every page of a company. `me` is loaded once here; useCan reads the permissions from it.
 * Cost: two operations per page load, `Shell` and `ShellAccount`, and `InboxWaitingCount` for those who read conversations,
 * all three at the same time. The bell asks for notices from the browser; see ShellNotifications.
 */
export default async function CompanyLayout({ children, params }: { children: ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await requireStaff(slug);
  // The menu shows how many conversations wait for a person (PILOT-F2). The session knows the permission already, so
  // the count runs beside the other two instead of after them.
  const [shell, account, waitingCount] = await Promise.all([
    runOperation(context, ShellDocument, {}),
    runOperation(context, ShellAccountDocument, {}, { surface: "account" }),
    context.session.can(INBOX_PERMISSION) ? runOperation(context, InboxWaitingCountDocument, {}) : null,
  ]);
  const permissions = shell.me.role.permissions.map((entry) => entry.permission);
  const has = new Set(permissions);
  const waiting = waitingCount?.conversations.totalCount ?? 0;
  const companies = account.account.memberships
    .filter((membership) => membership.status === "ACTIVE")
    .map((membership) => ({ slug: membership.tenantSlug, name: membership.tenantName }));

  return (
    <ShellProvider value={{ slug, memberId: shell.me.id, tenantStatus: shell.tenant.status, permissions }}>
      <GraphQLProvider slug={slug}>
        <ToastProvider>
          <AppShell
            menu={staffMenu(slug, (permission) => has.has(permission), { inbox: waiting })}
            tenant={{ name: shell.tenant.legalName, slug: shell.tenant.slug, status: shell.tenant.status }}
            member={{ name: shell.me.name, email: shell.me.email }}
            companies={companies}
            notifications={<ShellNotifications waiting={waiting} answersCustomers={has.has(REPLY_PERMISSION)} />}
            notificationSettingsHref={notificationSettingsHref(slug)}
          >
            {children}
          </AppShell>
        </ToastProvider>
      </GraphQLProvider>
    </ShellProvider>
  );
}
