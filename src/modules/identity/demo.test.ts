import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { getNamedType, isObjectType, type GraphQLSchema } from "graphql";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { POST as startDemoRoute } from "@/app/auth/demo/route";
import { GET as demoState } from "@/app/health/demo/route";
import { POST as forgotPassword } from "@/app/auth/password/forgot/route";
import { POST as signIn } from "@/app/auth/sign-in/route";
import { POST as signOut } from "@/app/auth/sign-out/route";
import { PORTAL_AUTH_PATHS } from "@/modules/portal/rules";
import { config } from "@/platform/config";
import { createDatabase } from "@/platform/db";
import { accountSchema } from "@/platform/graphql/account/schema";
import { staffSchema } from "@/platform/graphql/staff/schema";
import { companySlugOfHost } from "@/platform/hosts";
import { log } from "@/platform/log";
import { countAttempt } from "@/platform/rate-limit";
import { asSystem } from "@/platform/tenancy";
import { HOUR_MS, MINUTE_MS } from "@/platform/time/units";
import { demoCompany, holdDemoAddress } from "../../../test/demo";
import { account, addMember, APP, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { DEMO_SESSION_HOURS, DEMO_SESSION_MAX_AGE_SECONDS, DEMO_SESSIONS_PER_IP_HOUR } from "./demo";
import { SESSION_COOKIE } from "./rules";
import { DEMO_REQUESTS_PER_MINUTE, sessionOfToken } from "./sessions";

// PILOT-B11.3 (#583) through HTTP: /auth/demo, the demo session on both GraphQL endpoints and under /auth, and the
// refusal of every change. docs/milestones/pilot/backend.md#pilot-b11-public-demo, done when 2, 8, 9 and 10.

const database = createDatabase(inject("databaseUrl"));
const owner = createDatabase(inject("ownerDatabaseUrl"));

let demo: { id: string; slug: string };
let real: TestLogin;
let alpha: { id: string; slug: string };
/** Ends the hold of the address `demo`, which src/modules/demo/copies.test.ts moves to new copies. */
let releaseDemoAddress: () => Promise<void>;
/** Waiting for the address `demo` can last while another file builds two copies of the demo company. */
const DEMO_ADDRESS_WAIT_MS = 600_000;

beforeAll(async () => {
  releaseDemoAddress = await holdDemoAddress(inject("ownerDatabaseUrl"));
  demo = await demoCompany(owner);
  real = await createLogin(owner, "Real Owner");
  alpha = await createStaffCompany(owner, real);
  config().DEMO_ENABLED = true;
}, DEMO_ADDRESS_WAIT_MS);

afterEach(() => {
  config().DEMO_ENABLED = true;
  vi.restoreAllMocks();
});

afterAll(async () => {
  await releaseDemoAddress?.();
  config().DEMO_ENABLED = false;
  await database.$disconnect();
  await owner.$disconnect();
});

/** A different documentation address for each call, so the limit per IP is met only where a test wants it. */
let nextIp = 1;
const anIp = () => `203.0.${Math.floor(nextIp / 250)}.${(nextIp++ % 250) + 1}`;

function post(handler: (request: Request) => Promise<Response>, path: string, body: unknown, options: { cookie?: string | null; ip?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "user-agent": "Mozilla/5.0 (Macintosh; Mac OS X) Chrome/140" };
  if (options.cookie) headers.cookie = `${SESSION_COOKIE}=${options.cookie}`;
  headers["x-forwarded-for"] = `198.51.100.1, ${options.ip ?? anIp()}`;
  return handler(new Request(`${APP}${path}`, { method: "POST", headers, body: JSON.stringify(body) }));
}

function cookieOf(response: Response): string | null {
  const header = response.headers.getSetCookie().find((value) => value.startsWith(`${SESSION_COOKIE}=`));
  return header?.split(";")[0].split("=")[1] || null;
}

/** Starts a demo session and returns its cookie. */
async function demoSession(role: "owner" | "specialist" = "owner", ip?: string): Promise<string> {
  const response = await post(startDemoRoute, "/auth/demo", { role }, { ip });
  expect(response.status).toBe(200);
  return cookieOf(response)!;
}

describe("/health/demo", () => {
  const state = async () => {
    const answer = await demoState(new Request(`${APP}/health/demo`));
    return { status: answer.status, body: (await answer.json()) as { status: string } };
  };

  it("answers ready for a copy at demo with a demo login per role, and signs no one in", async () => {
    const sessions = await owner.userSession.count();
    expect(await state()).toEqual({ status: 200, body: { status: "ready" } });
    expect(await owner.userSession.count()).toBe(sessions);
  });

  it("answers 503 missing without a copy at demo, or when a role has no demo login, and off while the demo is off", async () => {
    await owner.tenant.update({ where: { id: demo.id }, data: { slug: `demo-away-${demo.id.slice(-8)}` } });
    try {
      expect(await state()).toEqual({ status: 503, body: { status: "missing" } });
    } finally {
      await owner.tenant.update({ where: { id: demo.id }, data: { slug: "demo" } });
    }
    const specialist = await owner.membership.findFirstOrThrow({ where: { tenantId: demo.id, status: "active", role: { key: "specialist" }, user: { isDemo: true } } });
    await owner.membership.update({ where: { id: specialist.id }, data: { status: "removed" } });
    try {
      expect(await state()).toEqual({ status: 503, body: { status: "missing" } });
    } finally {
      await owner.membership.update({ where: { id: specialist.id }, data: { status: "active" } });
    }
    config().DEMO_ENABLED = false;
    expect(await state()).toEqual({ status: 200, body: { status: "off" } });
  });
});

describe("/auth/demo", () => {
  it("signs the visitor in as the demo login of the role for 4 hours, without email or password", async () => {
    const info = vi.spyOn(log, "info");
    const before = Date.now();
    const response = await post(startDemoRoute, "/auth/demo", { role: "owner" }, { ip: "203.0.113.7" });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { url: string; expires_at: string };
    expect(body.url).toBe(`/t/${demo.slug}`);
    const ends = new Date(body.expires_at).getTime();
    expect(ends).toBeGreaterThanOrEqual(before + DEMO_SESSION_HOURS * HOUR_MS);
    expect(ends).toBeLessThanOrEqual(Date.now() + DEMO_SESSION_HOURS * HOUR_MS);
    expect(response.headers.getSetCookie()[0]).toContain(`Max-Age=${DEMO_SESSION_MAX_AGE_SECONDS}`);

    const cookie = cookieOf(response)!;
    const session = await sessionOfToken(cookie);
    expect(session?.demo).toEqual({ retryAfter: null });
    const row = await owner.userSession.findUniqueOrThrow({ where: { id: session!.id } });
    expect(row.expiresAt.getTime()).toBe(ends);
    expect(row.ip).toBeNull();
    expect((await owner.appUser.findUniqueOrThrow({ where: { id: session!.userId } })).isDemo).toBe(true);

    // One log line with the role and without the address.
    const lines = info.mock.calls.filter(([message]) => message === "Demo session started");
    expect(lines).toEqual([["Demo session started", { role: "owner" }]]);
    expect(JSON.stringify(info.mock.calls)).not.toContain("203.0.113.7");

    const specialist = await post(startDemoRoute, "/auth/demo", { role: "specialist" });
    expect(((await specialist.json()) as { url: string }).url).toBe(`/t/${demo.slug}/work`);
  });

  it("gives many visitors of one demo login their own sessions", async () => {
    const first = await demoSession();
    const second = await demoSession();
    expect(first).not.toBe(second);
    const [one, two] = await Promise.all([sessionOfToken(first), sessionOfToken(second)]);
    expect(one!.userId).toBe(two!.userId);
    expect(one!.id).not.toBe(two!.id);
  });

  it("refuses a role other than owner and specialist", async () => {
    const response = await post(startDemoRoute, "/auth/demo", { role: "admin" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "VALIDATION" });
  });

  it("answers 409 signed_in next to a real session, and replaces a demo session", async () => {
    const response = await post(startDemoRoute, "/auth/demo", { role: "owner" }, { cookie: real.cookie });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "CONFLICT", reason: "signed_in" });
    expect(await sessionOfToken(real.cookie)).not.toBeNull();

    const old = await demoSession();
    const replaced = await post(startDemoRoute, "/auth/demo", { role: "specialist" }, { cookie: old });
    expect(replaced.status).toBe(200);
    expect(await sessionOfToken(old)).toBeNull();
  });

  // Done when 9.
  it("answers 429 with Retry-After to the 21st demo session of one IP in an hour", async () => {
    const ip = "203.0.113.200";
    await asSystem((tx) => countAttempt(tx, `demo-session:ip:${ip}`, HOUR_MS, new Date(), DEMO_SESSIONS_PER_IP_HOUR - 1));
    expect((await post(startDemoRoute, "/auth/demo", { role: "owner" }, { ip })).status).toBe(200);
    const refused = await post(startDemoRoute, "/auth/demo", { role: "owner" }, { ip });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("answers 404 while DEMO_ENABLED is false, and open demo sessions end with their next request", async () => {
    const cookie = await demoSession();
    config().DEMO_ENABLED = false;
    expect((await post(startDemoRoute, "/auth/demo", { role: "owner" })).status).toBe(404);
    expect((await account(cookie, "{ account { id } }")).errors?.[0].extensions?.code).toBe("UNAUTHENTICATED");
    config().DEMO_ENABLED = true;
    // Ended, not paused: switching the demo on again does not bring it back.
    expect(await sessionOfToken(cookie)).toBeNull();
  });
});

describe("a demo session", () => {
  // The logins of a built demo company are members of its old copies too, until the purge deletes them.
  it("reads the demo company and its account", async () => {
    const cookie = await demoSession();
    expect((await staff(demo.slug, cookie, "{ tenant { slug isDemo } }")).data?.tenant).toEqual({ slug: demo.slug, isDemo: true });
    expect((await account(cookie, "{ account { isDemo memberships { tenantSlug } } }")).data?.account).toMatchObject({ isDemo: true, memberships: expect.arrayContaining([{ tenantSlug: demo.slug }]) });
  });

  // Done when 8.
  it("gets not found for any other company, even with a membership there", async () => {
    const cookie = await demoSession();
    const session = await sessionOfToken(cookie);
    const user = await owner.appUser.findUniqueOrThrow({ where: { id: session!.userId } });
    const other = await createStaffCompany(owner, real);
    await addMember(owner, other.id, { userId: user.id, email: user.email, fullName: user.fullName, cookie }, "owner");
    expect((await staff(alpha.slug, cookie, "{ tenant { id } }")).errors?.[0].extensions?.code).toBe("NOT_FOUND");
    expect((await staff(other.slug, cookie, "{ tenant { id } }")).errors?.[0].extensions?.code).toBe("NOT_FOUND");
    // Out of the list of the account again, for the other tests of the demo login.
    await owner.membership.updateMany({ where: { tenantId: other.id, userId: user.id }, data: { status: "removed" } });
  });

  it("answers RATE_LIMITED above 120 requests in a minute", async () => {
    const cookie = await demoSession();
    const session = await sessionOfToken(cookie);
    await asSystem((tx) => countAttempt(tx, `demo-requests:${session!.id}`, MINUTE_MS, new Date(), DEMO_REQUESTS_PER_MINUTE));
    expect((await staff(demo.slug, cookie, "{ tenant { id } }")).errors?.[0].extensions?.code).toBe("RATE_LIMITED");
  });

  it("does not slow down a real session", async () => {
    for (let request = 0; request < 3; request += 1) expect((await sessionOfToken(real.cookie))?.demo).toBeUndefined();
  });
});

/** A document for every mutation of a schema, with its arguments as variables, so a new mutation is tested too. */
function mutationsOf(schema: GraphQLSchema): { name: string; query: string }[] {
  return Object.values(schema.getMutationType()!.getFields()).map((field) => {
    const variables = field.args.map((arg) => `$${arg.name}: ${String(arg.type)}`).join(", ");
    const args = field.args.map((arg) => `${arg.name}: $${arg.name}`).join(", ");
    const payload = getNamedType(field.type);
    const selection = isObjectType(payload) && payload.getFields().errors ? "{ errors { code reason } }" : "";
    return {
      name: field.name,
      query: `mutation${variables ? `(${variables})` : ""} { ${field.name}${args ? `(${args})` : ""} ${selection} }`,
    };
  });
}

/** A fingerprint of every row of the demo company and of its logins, read past row-level security. */
async function rowsOfDemo(): Promise<string> {
  const tables = await owner.$queryRaw<{ name: string }[]>`
    select c.table_name as name from information_schema.columns c
    join information_schema.tables t on t.table_name = c.table_name and t.table_schema = c.table_schema
    where c.table_schema = 'public' and c.column_name = 'tenant_id' and c.is_nullable = 'NO' and t.table_type = 'BASE TABLE'
    order by 1`;
  const parts: string[] = [];
  for (const { name } of tables) {
    const [row] = await owner.$queryRawUnsafe<{ hash: string | null }[]>(
      `select md5(string_agg(t::text, ',' order by t::text)) as hash from "${name}" t where tenant_id = $1::uuid`,
      demo.id,
    );
    parts.push(`${name}:${row.hash}`);
  }
  const [tenant] = await owner.$queryRawUnsafe<{ hash: string }[]>(`select md5(t::text) as hash from tenant t where id = $1::uuid`, demo.id);
  // Only the demo logins of this company: a copy that demo.test.ts of the demo module builds at the same time adds its own.
  const [users] = await owner.$queryRawUnsafe<{ hash: string }[]>(
    `select md5(string_agg(u::text, ',' order by u.id)) as hash from app_user u where is_demo and id in (select user_id from membership where tenant_id = $1::uuid)`,
    demo.id,
  );
  return [...parts, tenant.hash, users.hash].join("\n");
}

// Done when 2.
describe("every change of a demo session", () => {
  it("answers READ_ONLY with demo for each mutation of the staff and the account schema, and changes no row", async () => {
    // Two sessions, because one sends more requests than DEMO_REQUESTS_PER_MINUTE allows.
    const cookie = await demoSession();
    const other = await demoSession();
    const before = await rowsOfDemo();
    const staffMutations = mutationsOf(staffSchema);
    const accountMutations = mutationsOf(accountSchema);
    expect(staffMutations.length).toBeGreaterThan(50);
    expect(staffMutations.map((m) => m.name)).toContain("uploadCreate");
    const wrong: string[] = [];
    for (const [ask, mutations] of [
      [(query: string) => staff(demo.slug, cookie, query), staffMutations],
      [(query: string) => account(other, query), accountMutations],
    ] as const) {
      for (const { name, query } of mutations) {
        const answer = await ask(query);
        const errors = answer.data?.[name]?.errors;
        if (answer.errors || JSON.stringify(errors) !== JSON.stringify([{ code: "READ_ONLY", reason: "demo" }])) wrong.push(`${name}: ${JSON.stringify(answer)}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(await rowsOfDemo()).toBe(before);
  });

  it("answers 403 READ_ONLY with demo under /auth, except sign-out and /auth/demo", async () => {
    const cookie = await demoSession();
    // The sign-in of customers answers only on the host of a company, and the demo company has none (PILOT-B7, B11).
    const portalOnly: string[] = [PORTAL_AUTH_PATHS.magicLink, PORTAL_AUTH_PATHS.confirm];
    const routes = authRoutes().filter((path) => path !== "/auth/sign-out" && path !== "/auth/demo");
    expect(routes).toEqual(expect.arrayContaining(["/auth/sign-in", "/auth/sign-up", "/auth/password/forgot", "/auth/password/reset", ...portalOnly]));
    for (const path of routes) {
      const { POST } = (await import(`@/app${path}/route`)) as { POST: (request: Request) => Promise<Response> };
      const response = await post(POST, path, {}, { cookie });
      if (portalOnly.includes(path)) {
        expect(response.status, path).toBe(404);
        continue;
      }
      expect(response.status, path).toBe(403);
      expect(await response.json(), path).toMatchObject({ code: "READ_ONLY", reason: "demo" });
    }
    expect((await post(signOut, "/auth/sign-out", {}, { cookie })).status).toBe(204);
    expect(await sessionOfToken(cookie)).toBeNull();
  });
});

/** The paths under /auth with a route of their own, read from the folders, so a new route is tested too. */
function authRoutes(): string[] {
  const found: string[] = [];
  const walk = (folder: string, path: string) => {
    for (const entry of readdirSync(folder)) {
      const full = join(folder, entry);
      if (statSync(full).isDirectory()) walk(full, `${path}/${entry}`);
      else if (entry === "route.ts") found.push(path);
    }
  };
  walk("src/app/auth", "/auth");
  return found;
}

describe("a demo login", () => {
  // Done when 8.
  it("cannot sign in with a password, and asking for a new one sends nothing", async () => {
    const cookie = await demoSession();
    const user = await owner.appUser.findUniqueOrThrow({ where: { id: (await sessionOfToken(cookie))!.userId } });
    const signedIn = await post(signIn, "/auth/sign-in", { email: user.email, password: "a long enough password" });
    expect(signedIn.status).toBe(400);
    expect(await signedIn.json()).toMatchObject({ reason: "wrong_sign_in" });
    expect((await post(forgotPassword, "/auth/password/forgot", { email: user.email })).status).toBe(202);
    expect(await owner.accountMessage.count({ where: { email: user.email } })).toBe(0);
  });
});

// Done when 10, for the portal: the hosts of the demo company and its copies are no company.
describe("the hosts of the demo company", () => {
  it("are no company for the portal", () => {
    const platform = new URL(config().APP_URL).host.replace(/^app\./, "");
    for (const label of ["demo", "demo-20261221", "demo-old-20261220"]) expect(companySlugOfHost(`${label}.${platform}`), label).toBeNull();
    expect(companySlugOfHost(`demolition-pros.${platform}`)).toBe("demolition-pros");
    expect(companySlugOfHost(`bright.${platform}`)).toBe("bright");
  });
});
