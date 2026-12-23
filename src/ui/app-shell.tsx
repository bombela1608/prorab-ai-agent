"use client";

import * as Radix from "@radix-ui/react-dialog";
import * as Menu from "@radix-ui/react-dropdown-menu";
import {
  Banknote,
  Briefcase,
  Calendar,
  ChevronDown,
  ClipboardList,
  FilePenLine,
  FileText,
  Inbox,
  LayoutDashboard,
  ListChecks,
  Menu as MenuIcon,
  Settings,
  Target,
  UserRound,
  Users,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { Callout } from "./callout";
import { ConfirmDialog } from "./confirm-dialog";
import { clearOffline, waitingCount } from "./data/offline-store";
import { useMenuCounts } from "./data/menu-counts";
import { clearRecentRecords } from "./data/recent-records";
import { useOptionalShell } from "./data/shell";
import { BrandMark } from "./brand-mark";
import { cn } from "./cn";
import { DemoBanner } from "./demo-banner";
import { currentHref, type MenuGroup } from "./menu";
import { t } from "./messages";
import { keepOpenOnToast } from "./toast";

const ICONS: Record<string, LucideIcon> = {
  dashboard: LayoutDashboard,
  inbox: Inbox,
  calendar: Calendar,
  myVisits: Wrench,
  tasks: ListChecks,
  leads: Target,
  quotes: FilePenLine,
  orders: ClipboardList,
  customers: UserRound,
  services: Briefcase,
  invoices: FileText,
  payments: Banknote,
  team: Users,
  settings: Settings,
};

export interface AppShellProps {
  menu: MenuGroup[];
  /** `isDemo`: the company of the public demo, which shows the demo banner on every page (PILOT-F10). */
  tenant: { name: string; slug: string; status: string; isDemo?: boolean };
  /** The website of the product, which "Leave the demo" opens. Needed when the tenant is the demo. */
  websiteUrl?: string;
  member: { name: string; email: string };
  /** The companies of the login. With more than one, the top bar offers to switch. */
  companies: { slug: string; name: string }[];
  /** The search of the top bar (PILOT-F9). */
  search?: ReactNode;
  /** The bell of the top bar (PILOT-F9). */
  notifications?: ReactNode;
  /** The page of the person's notification settings, in the person menu. */
  notificationSettingsHref?: string;
  /** The tour of the demo company (PILOT-F11). With it the demo banner offers "Show me around". */
  tour?: ReactNode;
  children: ReactNode;
}

function Navigation({ menu, onNavigate }: { menu: MenuGroup[]; onNavigate?: () => void }) {
  const currentLink = currentHref(menu, usePathname() ?? "");
  // A number counted again on the page is newer than the one of the page load (#164).
  const counts = useMenuCounts();
  const link = (href: string, text: string, icon?: LucideIcon, nested = false, count?: number) => {
    const Icon = icon;
    const current = href === currentLink;
    return (
      <Link
        href={href}
        onClick={onNavigate}
        aria-current={current ? "page" : undefined}
        className={cn(
          "relative flex min-h-control-touch lg:min-h-control items-center gap-3 rounded-control px-3 text-base transition-colors duration-[var(--motion-fast)]",
          nested && "pl-11",
          current
            ? "bg-brand-soft font-bold text-brand before:absolute before:inset-y-2 before:left-0 before:w-1 before:rounded-pill before:bg-brand"
            : "font-medium text-text hover:bg-surface-muted hover:text-brand",
        )}
      >
        {Icon && <Icon aria-hidden size={20} className="shrink-0" />}
        {text}
        {count ? (
          <>
            <span aria-hidden className="ml-auto rounded-pill bg-brand px-2 text-sm font-bold text-on-brand">
              {count}
            </span>
            <span className="sr-only">{t("shell.navCount", { count })}</span>
          </>
        ) : null}
      </Link>
    );
  };
  return (
    <nav aria-label={t("shell.mainMenu")}>
      <ul className="space-y-1">
        {menu.map((group) => (
          <li key={group.key}>
            {group.children ? (
              <>
                <p className="mt-3 flex min-h-control items-center gap-3 border-t border-border px-3 pt-3 text-sm font-bold tracking-wide text-text-muted">
                  {(() => {
                    const Icon = ICONS[group.key];
                    return Icon ? <Icon aria-hidden size={20} /> : null;
                  })()}
                  {group.label}
                </p>
                <ul className="space-y-1">
                  {group.children.map((child) => (
                    <li key={child.key}>{link(child.href, child.label, undefined, true)}</li>
                  ))}
                </ul>
              </>
            ) : (
              link(group.href, group.label, ICONS[group.key], false, counts[group.key] ?? group.count)
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}

const MENU_CONTENT = "z-50 min-w-56 rounded-control border border-border bg-surface p-1 shadow-overlay";
const MENU_ITEM = "flex cursor-pointer items-center rounded-control px-3 py-2 text-base text-text outline-none data-[highlighted]:bg-surface-muted";

/**
 * Staff frame: menu, top bar and content. Below 1024 px the menu becomes a drawer.
 * Shows a banner when the company is read-only, and the demo banner in the demo. See docs/ui/components.md#appshell.
 */
export function AppShell({ menu, tenant, member, companies, search, notifications, notificationSettingsHref, websiteUrl = "/", tour, children }: AppShellProps) {
  const [open, setOpen] = useState(false);
  const signOut = useRef<HTMLFormElement>(null);
  const memberId = useOptionalShell()?.memberId ?? null;
  const [unsent, setUnsent] = useState(0);
  // Steps that wait on this device are deleted at sign-out, after asking (MVP-F8); so are the pages kept for them, and
  // the records last opened from the search (PILOT-F9).
  // Signing out never depends on the storage of the browser, which a private window or a policy may block: on a shared
  // device the session must end even if the kept steps cannot be read or deleted.
  const leave = async () => {
    try {
      clearRecentRecords();
      if (memberId) await clearOffline(memberId);
    } catch {
      // Nothing could be kept where nothing can be read.
    } finally {
      signOut.current?.requestSubmit();
    }
  };
  const askToLeave = async () => {
    const count = memberId ? await waitingCount(memberId).catch(() => 0) : 0;
    if (count > 0) setUnsent(count);
    else await leave();
  };
  const others = companies.filter((company) => company.slug !== tenant.slug);

  return (
    <div className="flex min-h-screen flex-col bg-page font-body text-text">
      <a href="#main" className="sr-only z-50 rounded-control bg-surface p-3 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        {t("shell.skipToContent")}
      </a>

      <header data-top-bar="" className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-border bg-surface/95 px-4 backdrop-blur lg:px-6">
        <Radix.Root open={open} onOpenChange={setOpen}>
          <Radix.Trigger className="flex min-h-control-touch min-w-control-touch items-center justify-center rounded-control p-2 text-text hover:bg-surface-muted lg:hidden" aria-label={t("shell.openMenu")}>
            <MenuIcon aria-hidden size={20} />
          </Radix.Trigger>
          <Radix.Portal>
            <Radix.Overlay className="fixed inset-0 z-40 bg-text/40 lg:hidden" />
            <Radix.Content
              aria-describedby={undefined}
              onInteractOutside={keepOpenOnToast}
              className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col gap-4 overflow-y-auto bg-surface p-4 shadow-overlay lg:hidden"
            >
              <div className="flex items-center justify-between">
                <Radix.Title className="flex items-center gap-2 font-brand text-xl font-extrabold tracking-heading text-text">
                  <BrandMark />
                  {t("common.appName")}
                </Radix.Title>
                <Radix.Close className="rounded-control p-2 hover:bg-surface-muted" aria-label={t("shell.closeMenu")}>
                  <X aria-hidden size={20} />
                </Radix.Close>
              </div>
              <Navigation menu={menu} onNavigate={() => setOpen(false)} />
            </Radix.Content>
          </Radix.Portal>
        </Radix.Root>

        <span className="hidden w-52 items-center gap-2 font-brand text-xl font-extrabold tracking-heading text-text lg:flex">
          <BrandMark />
          {t("common.appName")}
        </span>

        {others.length > 0 ? (
          <Menu.Root>
            <Menu.Trigger className="flex min-h-control-touch lg:min-h-control min-w-0 items-center gap-1 rounded-control px-2 font-semibold text-text hover:bg-surface-muted">
              <span className="sr-only">{t("shell.switchCompany")}: </span>
              <span className="truncate">{tenant.name}</span>
              <ChevronDown aria-hidden size={16} className="shrink-0" />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content align="start" sideOffset={4} className={MENU_CONTENT}>
                <Menu.Label className="px-3 py-1 text-sm text-text-muted">{t("shell.companies")}</Menu.Label>
                {companies.map((company) => (
                  <Menu.Item key={company.slug} asChild className={MENU_ITEM}>
                    <a href={`/t/${encodeURIComponent(company.slug)}`} aria-current={company.slug === tenant.slug ? "true" : undefined}>
                      {company.name}
                    </a>
                  </Menu.Item>
                ))}
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
        ) : (
          <span className="min-w-0 truncate px-2 font-semibold">{tenant.name}</span>
        )}

        <div className="ml-auto flex items-center gap-2">
          {search}
          {notifications}
          <Menu.Root>
            <Menu.Trigger className="flex min-h-control-touch lg:min-h-control items-center gap-2 rounded-control px-2 hover:bg-surface-muted">
              <span aria-hidden className="flex size-8 items-center justify-center rounded-full bg-brand-soft text-sm font-semibold text-brand">
                {member.name
                  .split(" ")
                  .map((part) => part[0])
                  .slice(0, 2)
                  .join("")}
              </span>
              <span className="sr-only">{t("shell.personMenuPrefix")} </span>
              <span className="sr-only max-w-40 truncate text-base sm:not-sr-only">{member.name}</span>
              <ChevronDown aria-hidden size={16} />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content align="end" sideOffset={4} className={MENU_CONTENT}>
                <Menu.Label className="px-3 py-1 text-sm text-text-muted">{member.email}</Menu.Label>
                <Menu.Item asChild className={MENU_ITEM}>
                  <Link href="/account/me">{t("shell.myAccount")}</Link>
                </Menu.Item>
                {notificationSettingsHref && (
                  <Menu.Item asChild className={MENU_ITEM}>
                    <Link href={notificationSettingsHref}>{t("shell.notifications")}</Link>
                  </Menu.Item>
                )}
                <Menu.Item className={MENU_ITEM} onSelect={() => void askToLeave()}>
                  {t("shell.signOut")}
                </Menu.Item>
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
          <form ref={signOut} method="post" action="/auth/sign-out" className="hidden" />
          <ConfirmDialog
            open={unsent > 0}
            onOpenChange={(open) => !open && setUnsent(0)}
            title={t("work.signOutTitle")}
            consequence={t("work.signOutConsequence", { count: unsent })}
            confirmLabel={t("work.signOutConfirm")}
            destructive
            onConfirm={() => void leave()}
          />
        </div>
      </header>

      <div className="flex flex-1">
        {/* The menu is a navigation landmark of its own; an aside around it would add an unnamed complementary one. */}
        <div className="hidden w-64 shrink-0 border-r border-border bg-surface px-3 py-5 lg:block">
          <Navigation menu={menu} />
        </div>
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 p-4 focus:outline-none sm:p-6 lg:p-8">
          {tenant.isDemo ? (
            <DemoBanner websiteUrl={websiteUrl} showAround={tour != null} />
          ) : (
            tenant.status === "READ_ONLY" && (
              <Callout tone="warning" className="mb-6">
                {t("shell.readOnly")}
              </Callout>
            )
          )}
          {children}
          {tour}
        </main>
      </div>
    </div>
  );
}
