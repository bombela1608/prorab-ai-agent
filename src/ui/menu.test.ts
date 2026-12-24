import { describe, expect, it } from "vitest";
import { systemRoles } from "@/platform/permissions/roles";
import { currentHref, firstPage, firstPagePath, hasPage, staffMenu } from "./menu";

const allowing = (...permissions: string[]) => (permission: string) => permissions.includes(permission);

describe("staffMenu", () => {
  it("shows only built pages that the role may open, grouped under Team", () => {
    expect(staffMenu("alpha", () => true)).toEqual([
      { key: "dashboard", label: "Dashboard", href: "/t/alpha" },
      { key: "inbox", label: "Inbox", href: "/t/alpha/inbox" },
      { key: "calendar", label: "Calendar", href: "/t/alpha/calendar" },
      { key: "myVisits", label: "My visits", href: "/t/alpha/work" },
      { key: "tasks", label: "Tasks", href: "/t/alpha/tasks" },
      { key: "leads", label: "Leads", href: "/t/alpha/leads" },
      { key: "quotes", label: "Quotes", href: "/t/alpha/quotes" },
      { key: "orders", label: "Orders", href: "/t/alpha/orders" },
      { key: "customers", label: "Customers", href: "/t/alpha/customers" },
      { key: "services", label: "Services", href: "/t/alpha/services" },
      { key: "invoices", label: "Invoices", href: "/t/alpha/invoices" },
      { key: "payments", label: "Payments", href: "/t/alpha/payments" },
      {
        key: "team",
        label: "Team",
        href: "/t/alpha/team/employees",
        children: [
          { key: "employees", label: "Employees", href: "/t/alpha/team/employees" },
          { key: "members", label: "Members", href: "/t/alpha/team/members" },
          { key: "timeOff", label: "Time off", href: "/t/alpha/team/time-off" },
          { key: "shifts", label: "Shifts", href: "/t/alpha/team/shifts" },
        ],
      },
      {
        key: "settings",
        label: "Settings",
        href: "/t/alpha/settings/locations",
        children: [
          { key: "locations", label: "Locations", href: "/t/alpha/settings/locations" },
          { key: "tax", label: "Tax", href: "/t/alpha/settings/tax" },
          { key: "knowledge", label: "Knowledge", href: "/t/alpha/settings/knowledge" },
          { key: "assistant", label: "AI assistant", href: "/t/alpha/settings/assistant" },
          { key: "websiteChat", label: "Website chat", href: "/t/alpha/settings/assistant/website" },
          { key: "brand", label: "Brand", href: "/t/alpha/settings/brand" },
          { key: "channels", label: "Channels", href: "/t/alpha/settings/channels" },
        ],
      },
    ]);
  });

  // MVP-F4, done when 1: the menu of each role, from the permissions table. MVP-F5 and F6 add Leads, Orders and Customers, without HR;
  // MVP-F7 adds the calendar, without Finance, and time off for owner, admin and HR; MVP-F8 adds My visits for those who do work;
  // MVP-F9 adds Invoices and Payments for those who read them; PILOT-F2 adds the Inbox for those who read conversations;
  // PILOT-F9 adds Tasks for those who read tasks; PILOT-F3 adds Knowledge for those who read it;
  // PILOT-F4 adds Brand for those who manage the company; PILOT-F7 adds Channels for those who read them;
  // PILOT-F8 adds Shifts for those who plan shifts or visits.
  it.each([
    ["Owner", ["dashboard", "inbox", "calendar", "myVisits", "tasks", "leads", "quotes", "orders", "customers", "services", "invoices", "payments", "team:employees,members,timeOff,shifts", "settings:locations,tax,knowledge,assistant,websiteChat,brand,channels"]],
    ["Admin", ["dashboard", "inbox", "calendar", "myVisits", "tasks", "leads", "quotes", "orders", "customers", "services", "invoices", "payments", "team:employees,members,timeOff,shifts", "settings:locations,tax,knowledge,assistant,websiteChat,brand,channels"]],
    ["Operations", ["dashboard", "inbox", "calendar", "myVisits", "tasks", "leads", "quotes", "orders", "customers", "services", "invoices", "payments", "team:employees,shifts", "settings:tax,knowledge,assistant,websiteChat,channels"]],
    ["Finance", ["dashboard", "tasks", "leads", "quotes", "orders", "customers", "services", "invoices", "payments"]],
    ["HR", ["dashboard", "calendar", "tasks", "services", "team:employees,timeOff,shifts"]],
    ["Specialist", ["dashboard", "calendar", "myVisits", "tasks", "leads", "quotes", "orders", "customers", "services", "invoices", "payments", "team:employees"]],
  ] as const)("for %s has %j", (role, expected) => {
    const permissions = systemRoles()[role].map((entry) => entry.permission);
    const menu = staffMenu("alpha", (permission) => permissions.includes(permission));
    expect(menu.map((group) => (group.children ? `${group.key}:${group.children.map((child) => child.key).join(",")}` : group.key))).toEqual(expected);
  });

  it("puts the count of waiting conversations beside the Inbox", () => {
    expect(staffMenu("alpha", allowing("conversation.read"), { inbox: 3 })).toEqual([{ key: "inbox", label: "Inbox", href: "/t/alpha/inbox", count: 3 }]);
  });

  it("leaves out a group without entries", () => {
    expect(staffMenu("alpha", allowing("location.read"))).toEqual([]);
  });
});

describe("firstPage", () => {
  it.each([
    ["specialist", "/work"],
    ["finance", "/invoices"],
    ["hr", "/calendar"],
    ["owner", ""],
    ["operations", ""],
  ])("for %s is %s", (role, path) => {
    expect(firstPagePath(role)).toBe(path);
  });

  it("falls back to the first page of the menu while the wanted page is not built", () => {
    expect(firstPage("alpha", "hr", allowing("employee.read"))).toBe("/t/alpha/team/employees");
    expect(firstPage("alpha", "finance", allowing("tenant.read"))).toBe("/t/alpha");
  });

  it("is Invoices for finance", () => {
    expect(firstPage("alpha", "finance", allowing("tenant.read", "invoice.read"))).toBe("/t/alpha/invoices");
  });

  it("is the calendar for HR once it is built", () => {
    expect(firstPage("alpha", "hr", allowing("employee.read", "schedule.read"))).toBe("/t/alpha/calendar");
  });

  // MVP-F8: My visits is the first page of a specialist.
  it("is My visits for a specialist", () => {
    expect(firstPage("alpha", "specialist", allowing("tenant.read", "work.perform"))).toBe("/t/alpha/work");
  });
});

describe("hasPage", () => {
  it("is true only for a built page that the role may open", () => {
    expect(hasPage("alpha", "/settings/tax", allowing("catalog.manage"))).toBe(true);
    expect(hasPage("alpha", "/settings/tax", allowing("catalog.read"))).toBe(false);
    // Quotes are built since PILOT-F4; a page that is not in the menu is not.
    expect(hasPage("alpha", "/quotes", allowing("quote.read"))).toBe(true);
    expect(hasPage("alpha", "/marketing", () => true)).toBe(false);
  });
});

// Issue #26: the dashboard is a part of every address of the company, but is current only on its own page.
describe("currentHref", () => {
  const menu = staffMenu("alpha", () => true);

  it("is the longest link that the address belongs to", () => {
    expect(currentHref(menu, "/t/alpha")).toBe("/t/alpha");
    expect(currentHref(menu, "/t/alpha/calendar")).toBe("/t/alpha/calendar");
    expect(currentHref(menu, "/t/alpha/orders/0198")).toBe("/t/alpha/orders");
    expect(currentHref(menu, "/t/alpha/team/time-off")).toBe("/t/alpha/team/time-off");
  });

  it("is nothing for an address outside the menu, and not a link that only shares letters", () => {
    expect(currentHref(menu, "/account/me")).toBeNull();
    expect(currentHref(menu, "/t/alphabet")).toBeNull();
  });
});
