
// The system roles of the mock, read from the table in docs/api/permissions.md, so they never differ from it.
// MVP-B4 builds the real roles. "Own" in the table becomes the scope OWN.

export { parsePermissionTable, ROLE_NAMES, type RoleName, type Scope } from "@/platform/permissions/roles";
import { ROLE_NAMES, systemRoles, type Scope } from "@/platform/permissions/roles";

export interface MockRole {
  id: string;
  key: string;
  name: string;
  permissions: { permission: string; scope: Scope }[];
}

let cache: MockRole[] | undefined;

/** The six system roles with their permissions. */
export function mockRoles(): MockRole[] {
  if (!cache) {
    const table = systemRoles();
    cache = ROLE_NAMES.map((name, index) => ({
      id: `01960000-0000-7000-8000-0000000c000${index}`,
      key: name.toLowerCase(),
      name,
      permissions: table[name],
    }));
  }
  return cache;
}
