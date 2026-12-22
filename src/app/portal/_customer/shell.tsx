import type { ReactNode } from "react";
import { cn } from "@/ui/cn";
import { t } from "@/ui/messages";
import { PortalShell, type PortalCompany } from "@/ui/portal-shell";
import { INVOICES_PATH, ORDERS_PATH, PORTAL_HOME_PATH, PROFILE_PATH, QUOTES_PATH } from "../paths";

/** The tabs of a signed-in customer. Booking (PILOT-B6) and the chat (PILOT-B3) get theirs when they are built. */
export const CUSTOMER_TABS = [
  { key: "home", href: PORTAL_HOME_PATH },
  { key: "orders", href: ORDERS_PATH },
  { key: "quotes", href: QUOTES_PATH },
  { key: "invoices", href: INVOICES_PATH },
  { key: "profile", href: PROFILE_PATH },
] as const;

export type CustomerTab = (typeof CUSTOMER_TABS)[number]["key"];

/** The tabs as plain links, so they work without JavaScript. The tab of the page is marked as current. */
export function CustomerNav({ current }: { current: CustomerTab }) {
  return (
    <nav aria-label={t("portal.nav.label")} className="border-b border-border bg-surface">
      <ul className="mx-auto flex w-full max-w-2xl gap-1 overflow-x-auto px-2">
        {CUSTOMER_TABS.map((tab) => (
          <li key={tab.key}>
            <a
              href={tab.href}
              aria-current={tab.key === current ? "page" : undefined}
              className={cn(
                "inline-flex min-h-control-touch items-center border-b-2 px-2 text-base font-medium whitespace-nowrap",
                tab.key === current ? "border-brand text-text" : "border-transparent text-text-muted hover:text-text",
              )}
            >
              {t(`portal.nav.${tab.key}`)}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The frame of a page of a signed-in customer: the company and the tabs. */
export function CustomerPage({ company, current, children }: { company: PortalCompany; current: CustomerTab; children: ReactNode }) {
  return (
    <PortalShell company={company} nav={<CustomerNav current={current} />}>
      {children}
    </PortalShell>
  );
}
