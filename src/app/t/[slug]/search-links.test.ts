import { describe, expect, it } from "vitest";
import type { SubjectType } from "@/generated/graphql/staff";
import { staffMenu } from "@/ui/menu";
import { menuPages, recentEntries, recordHref, recordOf, resultGroups } from "./search-links";

// PILOT-F9: the search shows records by kind, each with a link to its page, and pages by name.

const result = (type: SubjectType, id: string, label: string, detail: string | null = null) => ({ subject: { type, id, label }, detail });

describe("search links", () => {
  it("links each kind to the page of its record", () => {
    expect(recordHref("alpha", { type: "CUSTOMER", id: "c1" })).toBe("/t/alpha/customers/c1");
    expect(recordHref("alpha", { type: "LEAD", id: "l1" })).toBe("/t/alpha/leads/l1");
    expect(recordHref("alpha", { type: "SALES_ORDER", id: "o1" })).toBe("/t/alpha/orders/o1");
    expect(recordHref("alpha", { type: "INVOICE", id: "i1" })).toBe("/t/alpha/invoices/i1");
    expect(recordHref("alpha", { type: "CONVERSATION", id: "v1" })).toBe("/t/alpha/inbox/v1");
    expect(recordHref("alpha", { type: "QUOTE", id: "q1" })).toBe("/t/alpha/quotes/q1");
    expect(recordHref("alpha", { type: "PAYMENT", id: "p1" })).toBeNull();
  });

  it("groups by kind in the order of the first record of each, and leaves out kinds without a page", () => {
    const groups = resultGroups("alpha", [
      result("INVOICE", "i1", "INV-104", "Maria Perez"),
      result("CUSTOMER", "c1", "Maria Perez", "+14155550100"),
      result("PAYMENT", "p1", "PAY-208"),
      result("QUOTE", "q1", "Q-208", "Hill Cafe"),
      result("INVOICE", "i2", "INV-1040", "Hill Cafe"),
    ]);
    expect(groups.map((group) => [group.title, group.entries.map((entry) => entry.label)])).toEqual([
      ["Invoices", ["INV-104", "INV-1040"]],
      ["Customers", ["Maria Perez"]],
      ["Quotes", ["Q-208"]],
    ]);
    expect(groups[1].entries[0]).toMatchObject({ detail: "+14155550100", href: "/t/alpha/customers/c1" });
  });

  it("keeps a record that was opened from the results or from the last opened, and no page", () => {
    const results = [result("CUSTOMER", "c1", "Maria Perez", "+14155550100")];
    const recent = [{ type: "LEAD", id: "l1", label: "J. Stone", detail: null }];
    expect(recordOf({ key: "CUSTOMER:c1", label: "Maria Perez", href: "" }, results, recent)).toEqual({ type: "CUSTOMER", id: "c1", label: "Maria Perez", detail: "+14155550100" });
    expect(recordOf({ key: "LEAD:l1", label: "J. Stone", href: "" }, results, recent)).toEqual(recent[0]);
    expect(recordOf({ key: "page:/t/alpha/leads", label: "Leads", href: "/t/alpha/leads" }, results, recent)).toBeNull();
  });

  it("names the kind of each last opened record", () => {
    expect(recentEntries("alpha", [{ type: "SALES_ORDER", id: "o1", label: "SO-512", detail: "Maria Perez" }, { type: "LEAD", id: "l1", label: "J. Stone", detail: null }])).toEqual([
      { key: "SALES_ORDER:o1", label: "SO-512", detail: "Order · Maria Perez", href: "/t/alpha/orders/o1" },
      { key: "LEAD:l1", label: "J. Stone", detail: "Lead", href: "/t/alpha/leads/l1" },
    ]);
  });

  it("offers the pages of the menu of the person, entries of groups included", () => {
    const pages = menuPages(staffMenu("alpha", () => true));
    expect(pages.map((page) => page.label)).toEqual(expect.arrayContaining(["Customers", "Employees", "Tax"]));
    expect(pages.map((page) => page.label)).not.toContain("Team");
  });
});
