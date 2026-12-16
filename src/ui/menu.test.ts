import { describe, expect, it } from "vitest";
import { firstPage, firstPagePath, staffMenu } from "./menu";

const allowing = (...permissions: string[]) => (permission: string) => permissions.includes(permission);

describe("staffMenu", () => {
  it("shows only built pages that the role may open, grouped under Team", () => {
    expect(staffMenu("alpha", () => true)).toEqual([
      { key: "team", label: "Team", href: "/t/alpha/team/employees", children: [{ key: "employees", label: "Employees", href: "/t/alpha/team/employees" }] },
    ]);
  });

  it("leaves out a group without entries", () => {
    expect(staffMenu("alpha", allowing("invoice.read", "tenant.read"))).toEqual([]);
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
});
