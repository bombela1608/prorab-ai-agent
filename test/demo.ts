import pg from "pg";
import { DEMO_SLUG, type DemoRole } from "@/app/demo/paths";
import type { Database } from "@/platform/db";
import { newId } from "@/platform/ids";
import { addMember, createLogin, createStaffCompany } from "./staff";

// The demo company of PILOT-B11 for tests, made here until the script of B11.2 builds it. Every test file that needs it
// shares the one company with the address `demo`, because /auth/demo finds it by that address.

/** The demo logins made here: one per role, each with `is_demo`, no password and no other company. */
const LOGINS: Record<DemoRole, { fullName: string; role: string }> = {
  owner: { fullName: "Anna Lopez", role: "owner" },
  specialist: { fullName: "Dina Roy", role: "specialist" },
};

/** The demo company with a demo login for each role. Makes what is missing; safe to call from several files. */
export async function demoCompany(owner: Database): Promise<{ id: string; slug: string }> {
  let company = await owner.tenant.findUnique({ where: { slug: DEMO_SLUG }, select: { id: true, slug: true } });
  if (!company) {
    // Made as sign-up makes a company, with its roles, under another address, because the address `demo` is reserved.
    const made = await createStaffCompany(owner, await createLogin(owner, "Demo Builder"));
    try {
      company = await owner.tenant.update({ where: { id: made.id }, data: { slug: DEMO_SLUG }, select: { id: true, slug: true } });
    } catch {
      // Another test file made it at the same time.
      company = await owner.tenant.findUniqueOrThrow({ where: { slug: DEMO_SLUG }, select: { id: true, slug: true } });
    }
  }
  await owner.tenant.update({ where: { id: company.id }, data: { isDemo: true } });
  for (const [role, login] of Object.entries(LOGINS)) {
    const member = await owner.membership.findFirst({ where: { tenantId: company.id, status: "active", role: { key: login.role }, user: { isDemo: true } } });
    if (member) continue;
    const userId = newId();
    const email = `demo-${role}-${userId.slice(-12)}@example.com`;
    await owner.appUser.create({ data: { id: userId, email, fullName: login.fullName, emailVerifiedAt: new Date(), isDemo: true } });
    await addMember(owner, company.id, { userId, email, fullName: login.fullName, cookie: "" }, login.role);
  }
  return company;
}

/** The key of the advisory lock that test files take while they use or replace the company at the address `demo`. */
const DEMO_ADDRESS_LOCK = 7_011_011;

/**
 * Waits until no other test file uses the address `demo`, and keeps it until the returned function is called. Files run
 * in parallel on one database, and the copies of B11.4 move the company at `demo` away, so a file that signs in to it
 * takes this first. The lock is held by a connection of its own, because an advisory lock belongs to its session.
 */
export async function holdDemoAddress(databaseUrl: string): Promise<() => Promise<void>> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  await client.query("select pg_advisory_lock($1)", [DEMO_ADDRESS_LOCK]);
  return async () => {
    await client.query("select pg_advisory_unlock($1)", [DEMO_ADDRESS_LOCK]);
    await client.end();
  };
}
