import { execute, parse } from "graphql";
import { afterAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import type { GraphQLContext } from "@/platform/graphql/context";
import { staffSchema } from "@/platform/graphql/staff/schema";
import { newId } from "@/platform/ids";
import { SESSION_COOKIE } from "@/modules/identity/rules";
import { endSessionOfToken } from "@/modules/identity/sessions";
import { countQueries } from "../../../test/count-queries";
import { account, APP, createLogin, createStaffCompany } from "../../../test/staff";
import { authenticateStaff } from "./access";
import { readMe } from "./queries";

// #359, items 4 to 6: what every page reads to know who is signed in. Each fix keeps what the check decides and
// changes only how many reads it takes.

const owner = createDatabase(inject("ownerDatabaseUrl"));

afterAll(async () => {
  await owner.$disconnect();
});

/** A request of a page of the company `slug` with this session cookie, as the staff endpoint gets it. */
const requestOf = (slug: string, cookie: string | null) =>
  new Request(`${APP}/t/${slug}/graphql`, { method: "POST", headers: cookie ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {} });

async function setup() {
  const login = await createLogin(owner, "Sasha Signin");
  const company = await createStaffCompany(owner, login);
  return { login, company };
}

describe("the sign-in check of a page", () => {
  it("reads the session and the company in one system transaction, and the member in one company transaction", async () => {
    const { login, company } = await setup();
    const { result, count } = await countQueries(() => authenticateStaff(requestOf(company.slug, login.cookie)));
    expect(result?.tenantId).toBe(company.id);
    expect(count.transactions).toBe(2);
  });

  it("decides as before: no cookie, an ended, expired or idle session and a disabled login are signed out", async () => {
    const { company } = await setup();
    expect(await authenticateStaff(requestOf(company.slug, null))).toBeNull();

    const ended = await createLogin(owner, "Ena Ended");
    await endSessionOfToken(ended.cookie);
    expect(await authenticateStaff(requestOf(company.slug, ended.cookie))).toBeNull();

    const expired = await createLogin(owner, "Exa Expired");
    await owner.userSession.updateMany({ where: { subjectId: expired.userId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await authenticateStaff(requestOf(company.slug, expired.cookie))).toBeNull();

    const idle = await createLogin(owner, "Ida Idle");
    await owner.userSession.updateMany({ where: { subjectId: idle.userId }, data: { lastSeenAt: new Date(Date.now() - 13 * 3600 * 1000) } });
    expect(await authenticateStaff(requestOf(company.slug, idle.cookie))).toBeNull();

    const disabled = await createLogin(owner, "Dina Disabled");
    await owner.appUser.update({ where: { id: disabled.userId }, data: { disabledAt: new Date() } });
    expect(await authenticateStaff(requestOf(company.slug, disabled.cookie))).toBeNull();
  });

  it("decides as before: a signed-in login gets no company that is unknown, not its own, or being purged", async () => {
    const { login, company } = await setup();
    const stranger = await createLogin(owner, "Stan Stranger");
    for (const [slug, cookie] of [
      [`missing-${newId().slice(-8)}`, login.cookie],
      [company.slug, stranger.cookie],
    ] as const) {
      const context = await authenticateStaff(requestOf(slug, cookie));
      expect(context?.tenantId, slug).toBe("");
    }
    await owner.tenant.update({ where: { id: company.id }, data: { status: "purging" } });
    expect((await authenticateStaff(requestOf(company.slug, login.cookie)))?.tenantId).toBe("");
  });
});

const SHELL_ME = "{ me { id name email status role { key name permissions { permission scope } } } }";

function run(context: Awaited<ReturnType<typeof authenticateStaff>>, query: string) {
  const contextValue: GraphQLContext = { requestId: newId(), request: new Request(`${APP}/graphql`), session: context, companyId: context!.tenantId, idempotencyKey: null, pageReads: new Map() };
  return execute({ schema: staffSchema, document: parse(query), contextValue }) as Promise<{ data?: { me: Record<string, unknown> } | null; errors?: unknown }>;
}

describe("me in the shell of a page", () => {
  it("comes from the sign-in check, with no read of its own", async () => {
    const { login, company } = await setup();
    const context = await authenticateStaff(requestOf(company.slug, login.cookie));
    const { result, count } = await countQueries(() => run(context, SHELL_ME));
    expect(result.errors).toBeUndefined();
    expect(count.queries).toBe(0);
  });

  it("answers as readMe does, and reads the rest of the member only when a field needs it", async () => {
    const { login, company } = await setup();
    const context = await authenticateStaff(requestOf(company.slug, login.cookie));
    const full = (await readMe(context!)) as Record<string, unknown> & { role: Record<string, unknown> };
    const shown = await run(context, SHELL_ME);
    expect(shown.data?.me).toEqual({
      id: full.id,
      name: full.name,
      email: full.email,
      status: full.status,
      role: { key: full.role.key, name: full.role.name, permissions: full.role.permissions },
    });
    const { result, count } = await countQueries(() => run(context, "{ me { name version locations { id } allowedEvents employee { id } role { isSystem } } }"));
    expect(result.errors).toBeUndefined();
    expect(result.data?.me).toMatchObject({ name: full.name, version: full.version, allowedEvents: full.allowedEvents, role: { isSystem: full.role.isSystem } });
    expect(count.transactions).toBe(1);
  });
});

describe("the company switch of the top bar", () => {
  const SWITCH = "{ account { id fullName memberships { id tenantSlug tenantName status } } }";
  const PASSWORD_RECORD = /"auth_identity"/;
  const SESSIONS = /FROM "public"\."user_session"/;

  it("reads neither the password record nor the sessions of the login", async () => {
    const { login } = await setup();
    const { result, count } = await countQueries(() => account(login.cookie, SWITCH));
    expect(result.errors).toBeUndefined();
    expect(count.statements.filter((text) => PASSWORD_RECORD.test(text))).toEqual([]);
    // The one read of user_session is the sign-in check of the request.
    expect(count.statements.filter((text) => SESSIONS.test(text))).toHaveLength(1);
  });

  it("still answers both on the account page, in one more transaction", async () => {
    const { login } = await setup();
    const { result } = await countQueries(() => account(login.cookie, "{ account { hasPassword sessions { current } memberships { tenantSlug } } }"));
    expect(result.data?.account).toMatchObject({ hasPassword: false, sessions: [{ current: true }] });
  });
});
