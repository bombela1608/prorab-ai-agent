import { readFileSync } from "node:fs";
import { join } from "node:path";

// The system roles, read from the table in docs/api/permissions.md, so code and document never differ.
// A new company gets them in MVP-B3; MVP-B4 checks them. "Own" in the table becomes the scope OWN.

export type Scope = "ALL" | "LOCATION" | "OWN";

export const ROLE_NAMES = ["Owner", "Admin", "Operations", "Finance", "HR", "Specialist"] as const;
export type RoleName = (typeof ROLE_NAMES)[number];

/** Reads the permissions table. Each row: | `permission` | Owner, Admin, Specialist (own) | operations |. */
export function parsePermissionTable(markdown: string): Record<RoleName, { permission: string; scope: Scope }[]> {
  const result = Object.fromEntries(ROLE_NAMES.map((name) => [name, [] as { permission: string; scope: Scope }[]])) as Record<
    RoleName,
    { permission: string; scope: Scope }[]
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

let cache: Record<RoleName, { permission: string; scope: Scope }[]> | undefined;

/**
 * The permissions of each system role. The file is read once per process. MVP-I5 copies docs/api/permissions.md into
 * the image with the application.
 */
export function systemRoles(): Record<RoleName, { permission: string; scope: Scope }[]> {
  cache ??= parsePermissionTable(readFileSync(join(process.cwd(), "docs/api/permissions.md"), "utf8"));
  return cache;
}

/** The key of a system role, such as `owner`. */
export const roleKey = (name: RoleName) => name.toLowerCase();
