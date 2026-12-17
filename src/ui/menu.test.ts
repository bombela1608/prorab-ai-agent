import { describe, expect, it } from "vitest";
import { firstPage, firstPagePath, hasPage, staffMenu } from "./menu";

const allowing = (...permissions: string[]) => (permission: string) => permissions.includes(permission);

describe("staffMenu", () => {
  it("shows only built pages that the role may open, grouped under Team", () => {
    expect(staffMenu("alpha", () => true)).toEqual([
      { key: "dashboard", label: "Dashboard", href: "/t/alpha" },
      { key: "services", label: "Services", href: "/t/alpha/services" },
      { key: "team", label: "Team", href: "/t/alpha/team/employees", children: [{ key: "employees", label: "Employees", href: "/t/alpha/team/employees" }] },
      {
        key: "settings",
        label: "Settings",
        href: "/t/alpha/settings/locations",
        children: [
          { key: "locations", label: "Locations", href: "/t/alpha/settings/locations" },
          { key: "tax", label: "Tax", href: "/t/alpha/settings/tax" },
        ],
      },
    ]);
  });

  it("leaves out a group without entries", () => {
    expect(staffMenu("alpha", allowing("invoice.read", "location.read"))).toEqual([]);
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
    expect(firstPage("alpha", "finance", allowing("invoice.read"))).toBeNull();
  });

  it("is the start page for a specialist until My visits is built", () => {
    expect(firstPage("alpha", "specialist", allowing("tenant.read", "work.perform"))).toBe("/t/alpha");
  });
});

describe("hasPage", () => {
  it("is true only for a built page that the role may open", () => {
    expect(hasPage("alpha", "/settings/tax", allowing("catalog.manage"))).toBe(true);
    expect(hasPage("alpha", "/settings/tax", allowing("catalog.read"))).toBe(false);
    expect(hasPage("alpha", "/leads", () => true)).toBe(false);
  });
});
