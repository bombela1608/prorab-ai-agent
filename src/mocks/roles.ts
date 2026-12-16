import { readFileSync } from "node:fs";
import { join } from "node:path";

// The system roles of the mock, read from the table in docs/api/permissions.md, so they never differ from it.
// MVP-B4 builds the real roles. "Own" in the table becomes the scope OWN.

export type Scope = "ALL" | "LOCATION" | "OWN";

export interface MockRole {
  id: string;
  key: string;
  name: string;
  permissions: { permission: string; scope: Scope }[];
}

export const ROLE_NAMES = ["Owner", "Admin", "Operations", "Finance", "HR", "Specialist"] as const;
export type RoleName = (typeof ROLE_NAMES)[number];

/** Reads the permissions table. Each row: | `permission` | Owner, Admin, Specialist (own) | operations |. */
export function parsePermissionTable(markdown: string): Record<RoleName, MockRole["permissions"]> {
  const result = Object.fromEntries(ROLE_NAMES.map((name) => [name, [] as MockRole["permissions"]])) as Record<
    RoleName,
    MockRole["permissions"]
  >;
  for (const line of markdown.split("\n")) {
    const match = /^\| `([a-z.]+)` \| ([^|]+) \|/.exec(line);
    if (!match) continue;
    const [, permission, roles] = match;
    for (const part of roles.split(",").map((value) => value.trim())) {
      if (part === "All") {
        for (const name of ROLE_NAMES) result[name].push({ permission, scope: "ALL" });
        continue;
      }
      const own = /^(\w+) \(own\)$/.exec(part);
      const name = (own ? own[1] : part) as RoleName;
      if (ROLE_NAMES.includes(name)) result[name].push({ permission, scope: own ? "OWN" : "ALL" });
    }
  }
  return result;
}

let cache: MockRole[] | undefined;

/** The six system roles with their permissions. */
export function mockRoles(): MockRole[] {
  if (!cache) {
    const table = parsePermissionTable(readFileSync(join(process.cwd(), "docs/api/permissions.md"), "utf8"));
    cache = ROLE_NAMES.map((name, index) => ({
      id: `01960000-0000-7000-8000-0000000c000${index}`,
      key: name.toLowerCase(),
      name,
      permissions: table[name],
    }));
  }
  return cache;
}
