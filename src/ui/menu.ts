import { t, type MessageKey } from "./messages";

// The menu of the staff app in the MVP. See MVP-F1 in docs/milestones/mvp/frontend.md and "Menu of the staff app" in docs/ui/README.md.

export interface MenuEntry {
  key: string;
  label: string;
  href: string;
  /** A number beside the entry, such as the conversations that wait for a person. */
  count?: number;
}

export interface MenuGroup extends MenuEntry {
  /** Team and Settings have entries; the others are one page. */
  children?: MenuEntry[];
}

interface Definition {
  key: string;
  path: string;
  /** The permission that shows the entry; with a list, any of them. Empty for a group. */
  permission: string | readonly string[];
  /** True once the page exists. Each story turns on its pages. */
  built: boolean;
  children?: Definition[];
}

/** The key of the inbox in the menu; its number is the conversations that wait for a person. */
export const INBOX_MENU_KEY = "inbox";

const DEFINITIONS: Definition[] = [
  { key: "dashboard", path: "", permission: "tenant.read", built: true },
  { key: INBOX_MENU_KEY, path: "/inbox", permission: "conversation.read", built: true },
  { key: "calendar", path: "/calendar", permission: "schedule.read", built: true },
  { key: "myVisits", path: "/work", permission: "work.perform", built: true },
  { key: "tasks", path: "/tasks", permission: "task.read", built: true },
  { key: "leads", path: "/leads", permission: "lead.read", built: true },
  { key: "quotes", path: "/quotes", permission: "quote.read", built: true },
  { key: "orders", path: "/orders", permission: "order.read", built: true },
  { key: "customers", path: "/customers", permission: "customer.read", built: true },
  { key: "services", path: "/services", permission: "catalog.read", built: true },
  { key: "invoices", path: "/invoices", permission: "invoice.read", built: true },
  { key: "payments", path: "/payments", permission: "payment.read", built: true },
  {
    key: "team",
    path: "/team",
    permission: "",
    built: true,
    children: [
      { key: "employees", path: "/team/employees", permission: "employee.read", built: true },
      { key: "members", path: "/team/members", permission: "member.read", built: true },
      { key: "timeOff", path: "/team/time-off", permission: "shift.manage", built: true },
      // The office reads the shifts to plan visits, HR plans them (PILOT-F8). The page opens for the same people.
      { key: "shifts", path: "/team/shifts", permission: ["shift.manage", "schedule.manage"], built: true },
    ],
  },
  {
    key: "settings",
    path: "/settings",
    permission: "",
    built: true,
    children: [
      { key: "locations", path: "/settings/locations", permission: "location.manage", built: true },
      { key: "tax", path: "/settings/tax", permission: "catalog.manage", built: true },
      { key: "knowledge", path: "/settings/knowledge", permission: "knowledge.read", built: true },
      { key: "assistant", path: "/settings/assistant", permission: "ai.read", built: true },
      { key: "websiteChat", path: "/settings/assistant/website", permission: "channel.read", built: true },
      { key: "brand", path: "/settings/brand", permission: "tenant.manage", built: true },
      { key: "channels", path: "/settings/channels", permission: "channel.read", built: true },
    ],
  },
];

const label = (key: string) => t(`shell.nav.${key}` as MessageKey);

/**
 * The menu of a person: each page only if their role may open it and the page exists. A group without entries is left
 * out. `counts` puts a number beside an entry, by its key.
 */
export function staffMenu(slug: string, can: (permission: string) => boolean, counts: Record<string, number> = {}): MenuGroup[] {
  const base = `/t/${encodeURIComponent(slug)}`;
  const allowed = (permission: Definition["permission"]) => (typeof permission === "string" ? !permission || can(permission) : permission.some(can));
  const visible = (definition: Definition) => definition.built && allowed(definition.permission);
  return DEFINITIONS.flatMap((definition): MenuGroup[] => {
    if (!definition.children) return visible(definition) ? [{ key: definition.key, label: label(definition.key), href: `${base}${definition.path}`, count: counts[definition.key] }] : [];
    const children = definition.children.filter(visible).map((child) => ({ key: child.key, label: label(child.key), href: `${base}${child.path}` }));
    return children.length > 0 ? [{ key: definition.key, label: label(definition.key), href: children[0].href, children }] : [];
  });
}

/** The first page after sign-in: My visits for a specialist, Invoices for finance, the calendar for HR, the start page for others. */
export function firstPagePath(roleKey: string): string {
  switch (roleKey) {
    case "specialist":
      return "/work";
    case "finance":
      return "/invoices";
    case "hr":
      return "/calendar";
    default:
      return "";
  }
}

/** The first page of a person that exists, or the first entry of the menu while it is not built. */
export function firstPage(slug: string, roleKey: string, can: (permission: string) => boolean): string | null {
  const wanted = `/t/${encodeURIComponent(slug)}${firstPagePath(roleKey)}`;
  const entries = staffMenu(slug, can).flatMap((group) => group.children ?? [group]);
  return entries.find((entry) => entry.href === wanted)?.href ?? entries[0]?.href ?? null;
}

/** True if the person has this page in their menu, such as `/leads`: it exists and their role may open it. */
export function hasPage(slug: string, path: string, can: (permission: string) => boolean): boolean {
  const href = `/t/${encodeURIComponent(slug)}${path}`;
  return staffMenu(slug, can).some((group) => group.href === href || group.children?.some((child) => child.href === href));
}

/**
 * The link of the menu that the address belongs to: the longest one that is the address or a part of it before a "/".
 * The dashboard, `/t/{slug}`, is a part of every address of the company, so it is current only on its own page (#26).
 */
export function currentHref(menu: MenuGroup[], pathname: string): string | null {
  const hrefs = menu.flatMap((group) => (group.children ? group.children.map((child) => child.href) : [group.href]));
  const matching = hrefs.filter((href) => pathname === href || pathname.startsWith(`${href}/`));
  return matching.sort((a, b) => b.length - a.length)[0] ?? null;
}
