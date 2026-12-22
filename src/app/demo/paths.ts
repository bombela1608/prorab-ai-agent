// Addresses of the demo of PILOT-F10. Without "use client", so server pages, routes and the mock can import them.

/** The start page of the demo. */
export const DEMO_PATH = "/demo";

/** The REST path that starts a demo session, as `/auth/demo` in docs/api/openapi.yaml. */
export const DEMO_AUTH_PATH = "/auth/demo";

/** The address of the demo company. `demo` and addresses that start with `demo-` are reserved (PILOT-B11). */
export const DEMO_SLUG = "demo";

/** The roles a visitor can look as, as `DemoStart.role` in openapi.yaml. */
export const DEMO_ROLES = ["owner", "specialist"] as const;
export type DemoRole = (typeof DEMO_ROLES)[number];

/** The query value of /demo after a demo session has ended. */
export const DEMO_ENDED_PARAM = "ended";

/** /demo with the message that the demo has ended. */
export const DEMO_ENDED_HREF = `${DEMO_PATH}?${DEMO_ENDED_PARAM}=1`;

export function isDemoRole(value: unknown): value is DemoRole {
  return DEMO_ROLES.includes(value as DemoRole);
}

/** The first page of a role in the demo company: the dashboard for the owner, My visits for the specialist. */
export function demoFirstPage(role: DemoRole): string {
  return role === "owner" ? `/t/${DEMO_SLUG}` : `/t/${DEMO_SLUG}/work`;
}

/**
 * True for a page of the demo company, such as `/t/demo/work?day=1`. Only demo logins are members of it, so sign-in
 * that leads back to such a page means that a demo session has ended.
 */
export function isDemoCompanyPage(path: string): boolean {
  const prefix = `/t/${DEMO_SLUG}`;
  return path === prefix || ["/", "?", "#"].some((next) => path.startsWith(`${prefix}${next}`));
}
