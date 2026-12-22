import type { ReactNode } from "react";
import { ShellAccountDocument } from "@/generated/graphql/account";
import { InboxWaitingCountDocument } from "@/generated/graphql/staff";
import { platformUrl } from "@/platform/hosts";
import { runOperation } from "@/platform/pages";
import { AppShell } from "@/ui/app-shell";
import { GraphQLProvider } from "@/ui/data/client";
import { MenuCountsProvider } from "@/ui/data/menu-counts";
import { ShellProvider } from "@/ui/data/shell";
import { INBOX_MENU_KEY, staffMenu } from "@/ui/menu";
import { ToastProvider } from "@/ui/toast";
import { notificationSettingsHref } from "./me/notifications/notification-paths";
import { MenuCountRefresh } from "./menu-count-refresh";
import { ShellNotifications } from "./shell-notifications";
import { ShellSearch } from "./shell-search";
import { countOrNothing } from "./menu-counts";
import { shellOf, staffOf } from "./shell-data";

/** Who may read the inbox, as the operations of PILOT-B1 require. */
const INBOX_PERMISSION = "conversation.read";
/** Who answers customers, and so hears of conversations that wait (PILOT-F9). */
const REPLY_PERMISSION = "conversation.reply";

/**
 * Frame of every page of a company. `me` is loaded once here; useCan reads the permissions from it.
 * Cost: two operations per page load, `Shell` and `ShellAccount`, and `InboxWaitingCount` for those who read conversations,
 * all three at the same time. The start page shares `Shell` and the session through ./shell-data. The bell asks for
 * notices from the browser; see ShellNotifications. MenuCountRefresh counts the waiting conversations again after each
 * move to another page.
 */
export default async function CompanyLayout({ children, params }: { children: ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await staffOf(slug);
  // The menu shows how many conversations wait for a person (PILOT-F2). The session knows the permission already, so
  // the count runs beside the other two instead of after them. A failing count leaves the badge out, not the page.
  const [shell, account, waitingCount] = await Promise.all([
    shellOf(slug),
    runOperation(context, ShellAccountDocument, {}, { surface: "account" }),
    context.session.can(INBOX_PERMISSION) ? countOrNothing(runOperation(context, InboxWaitingCountDocument, {})) : null,
  ]);
  const permissions = shell.me.role.permissions.map((entry) => entry.permission);
  const permissionsForAll = shell.me.role.permissions.filter((entry) => entry.scope === "ALL").map((entry) => entry.permission);
  const has = new Set(permissions);
  const waiting = waitingCount?.conversations.totalCount ?? 0;
  const counts = { [INBOX_MENU_KEY]: waiting };
  const menu = staffMenu(slug, (permission) => has.has(permission), counts);
  const companies = account.account.memberships
    .filter((membership) => membership.status === "ACTIVE")
    .map((membership) => ({ slug: membership.tenantSlug, name: membership.tenantName }));

  return (
    <ShellProvider value={{ slug, memberId: shell.me.id, tenantStatus: shell.tenant.status, isDemo: shell.tenant.isDemo, permissions, permissionsForAll }}>
      <GraphQLProvider slug={slug}>
        <ToastProvider>
          <MenuCountsProvider loaded={counts}>
            <MenuCountRefresh readsInbox={has.has(INBOX_PERMISSION)} />
            <AppShell
              menu={menu}
              tenant={{ name: shell.tenant.legalName, slug: shell.tenant.slug, status: shell.tenant.status, isDemo: shell.tenant.isDemo }}
              websiteUrl={platformUrl().href}
              member={{ name: shell.me.name, email: shell.me.email }}
              companies={companies}
              search={<ShellSearch menu={menu} />}
              notifications={<ShellNotifications waiting={waiting} answersCustomers={has.has(REPLY_PERMISSION)} />}
              notificationSettingsHref={notificationSettingsHref(slug)}
            >
              {children}
            </AppShell>
          </MenuCountsProvider>
        </ToastProvider>
      </GraphQLProvider>
    </ShellProvider>
  );
}
