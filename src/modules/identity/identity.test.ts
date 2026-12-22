import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { POST as forgotPassword } from "@/app/auth/password/forgot/route";
import { POST as resetPassword } from "@/app/auth/password/reset/route";
import { POST as signIn } from "@/app/auth/sign-in/route";
import { POST as signOut } from "@/app/auth/sign-out/route";
import { POST as signUp } from "@/app/auth/sign-up/route";
import { POST as resendVerification } from "@/app/auth/verify-email/resend/route";
import { POST as verifyEmail } from "@/app/auth/verify-email/route";
import { TERMS_VERSION } from "@/app/terms/version";
import { provisionCompany } from "@/modules/company/provision";
import { createDatabase } from "@/platform/db";
import type { EmailSender } from "@/platform/email";
import { createSmtpEmailSender } from "@/platform/email/smtp";
import { accountGraphQL } from "@/platform/graphql/endpoints";
import { newId } from "@/platform/ids";
import { SESSION_COOKIE, SIGN_IN_WINDOW_MINUTES } from "./rules";
import { HOUR_MS } from "@/platform/time/units";
import * as passwords from "./secrets";
import { countQueries } from "../../../test/count-queries";
import { ACCOUNT_MESSAGE_LEASE_MS, sendAccountMessages } from "./send-messages";
import { sessionOfToken } from "./sessions";

// MVP-B3 through HTTP: the route handlers of /auth and the account GraphQL endpoint, with the database of the test
// run and Mailpit. The worker's sending is called directly. See "Done when" of MVP-B3.

const APP = "http://localhost:3000";
const PASSWORD = "a long enough password";

const owner = createDatabase(inject("ownerDatabaseUrl"));
const mail = inject("mail");
let sender: ReturnType<typeof createSmtpEmailSender>;
/** Every secret the tests saw: passwords, cookies and link tokens. None may be stored in readable form. */
const secrets = new Set<string>([PASSWORD]);

beforeAll(async () => {
  sender = createSmtpEmailSender({ host: mail.host, port: mail.smtpPort, secure: false, from: "no-reply@test.example" });
});

afterAll(async () => {
  await owner.$disconnect();
});

const uniqueEmail = (name: string) => `${name}-${newId()}@test.example`;

/** An address in a range for examples. Each request gets its own, unless a test names one, so limits per IP do not add up. */
const randomIp = () => `10.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 254) + 1}`;

/** A POST as the load balancer passes it on. `ip: null` sends no address, as a request that passed no proxy. */
function post(handler: (request: Request) => Promise<Response>, path: string, body: unknown, options: { cookie?: string | null; origin?: string; ip?: string | null } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "user-agent": "Mozilla/5.0 (Macintosh; Mac OS X) Chrome/140" };
  if (options.cookie) headers.cookie = `${SESSION_COOKIE}=${options.cookie}`;
  if (options.origin) headers.origin = options.origin;
  const ip = options.ip === undefined ? randomIp() : options.ip;
  if (ip) headers["x-forwarded-for"] = `198.51.100.1, ${ip}`;
  return handler(new Request(`${APP}${path}`, { method: "POST", headers, body: JSON.stringify(body) }));
}

/** The session token that an answer sets, or null. */
function cookieOf(response: Response): string | null {
  const header = response.headers.getSetCookie().find((value) => value.startsWith(`${SESSION_COOKIE}=`));
  const token = header?.split(";")[0].split("=")[1] ?? null;
  if (token) secrets.add(token);
  return token || null;
}

/** Sends every waiting email, as the worker does round after round. */
async function sendAll(): Promise<void> {
  while ((await sendAccountMessages(new Date(), sender)) > 0);
}

/** How often and how long to look for an email: another test file may be sending it right now. */
const MAIL_TRIES = 25;
const MAIL_WAIT_MS = 200;

/** Waits until Mailpit has this many emails to the address: another test file may be sending one right now. */
async function waitForMails(email: string, count: number): Promise<void> {
  for (let attempt = 1; attempt <= MAIL_TRIES; attempt += 1) {
    await sendAll();
    const search = await fetch(`${mail.api}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
    const { messages } = (await search.json()) as { messages: unknown[] };
    if (messages.length >= count) return;
    await new Promise((resolve) => setTimeout(resolve, MAIL_WAIT_MS));
  }
  throw new Error(`Fewer than ${count} emails were sent to ${email}.`);
}

/** Waits until a statement waits for another transaction, as an update of a login waits for a sign-up that has not committed. */
async function waitForLockWait(): Promise<void> {
  for (let attempt = 1; attempt <= MAIL_TRIES; attempt += 1) {
    const [{ waiting }] = await owner.$queryRaw<{ waiting: number }[]>`
      select count(*)::int as waiting from pg_locks where locktype = 'transactionid' and not granted`;
    if (waiting > 0) return;
    await new Promise((resolve) => setTimeout(resolve, MAIL_WAIT_MS));
  }
  throw new Error("No update of a login waited for the lock.");
}

/** How often the test of the email order starts again when another test file sent its older email first. */
const HOLD_TRIES = 5;

/** Sends the waiting emails, then returns the newest link of the kind to the address from Mailpit. */
async function linkFor(email: string, page: "verify" | "reset"): Promise<string> {
  for (let attempt = 1; attempt <= MAIL_TRIES; attempt += 1) {
    // Every test file sends the waiting emails of the shared database. One that claimed ours may still be sending it.
    await sendAll();
    const search = await fetch(`${mail.api}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
    const { messages } = (await search.json()) as { messages: { ID: string }[] };
    for (const { ID } of messages) {
      const { Text } = (await (await fetch(`${mail.api}/api/v1/message/${ID}`)).json()) as { Text: string };
      const match = new RegExp(`${APP}/account/${page}/([A-Za-z0-9_-]+)`).exec(Text);
      if (match) {
        secrets.add(match[1]);
        return match[1];
      }
    }
    await new Promise((resolve) => setTimeout(resolve, MAIL_WAIT_MS));
  }
  throw new Error(`No ${page} link was sent to ${email}.`);
}

async function subjects(email: string): Promise<string[]> {
  await sendAll();
  const search = await fetch(`${mail.api}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
  const { messages } = (await search.json()) as { messages: { Subject: string }[] };
  return messages.map((message) => message.Subject);
}

async function account(cookie: string, query: string, variables: Record<string, unknown> = {}) {
  const response = await accountGraphQL(
    new Request(`${APP}/account/graphql`, {
      method: "POST",
      // Pages send a key with every change; queries ignore it.
      headers: { "content-type": "application/json", cookie: `${SESSION_COOKIE}=${cookie}`, "idempotency-key": newId() },
      body: JSON.stringify({ query, variables }),
    }),
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- answers are checked field by field in each test
  return (await response.json()) as { data?: Record<string, any>; errors?: { message: string; extensions?: { code?: string } }[] };
}

/** A verified login, signed in. Returns its email and session token. */
async function verifiedLogin(name: string, password = PASSWORD) {
  const email = uniqueEmail(name);
  secrets.add(password);
  expect((await post(signUp, "/auth/sign-up", { email, password, full_name: "Anna Lopez", terms_version: TERMS_VERSION })).status).toBe(201);
  const verified = await post(verifyEmail, "/auth/verify-email", { token: await linkFor(email, "verify"), password });
  expect(verified.status).toBe(200);
  return { email, cookie: cookieOf(verified)! };
}

const WORKSPACE = `mutation($input: WorkspaceInput!) { workspaceCreate(input: $input) { workspace { slug name url } errors { code reason field } } }`;
const ADDRESS = { line1: "12 Main St", line2: "", city: "Chicago", region: "IL", postalCode: "60601", country: "US" };
const workspaceInput = (slug: string) => ({ legalName: "Bright Home Services", slug, industry: "service_and_maintenance", country: "US", timeZone: "America/Chicago", currency: "USD", acceptedTermsVersion: TERMS_VERSION, address: ADDRESS });
const uniqueSlug = () => `bright-${newId().slice(-12)}`;

const MINUTE_MS = 60_000;
/** Time a test of a limit needs to stay inside one window of it. */
const WINDOW_LEFT_MS = 10_000;

/** Waits for the next window of a limit when little of this one is left (see insideOneMinute in widget.test.ts). */
async function insideOneWindow(windowMs: number) {
  const left = windowMs - (Date.now() % windowMs);
  if (left < WINDOW_LEFT_MS) await new Promise((resolve) => setTimeout(resolve, left + 100));
}

describe("sign-up to an active company", () => {
  it("works through HTTP, with the link read from Mailpit", async () => {
    const email = uniqueEmail("owner");
    const created = await post(signUp, "/auth/sign-up", { email: email.toUpperCase(), password: PASSWORD, full_name: "Anna Lopez", terms_version: TERMS_VERSION });
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ status: "email_unverified" });
    expect(cookieOf(created)).toBeNull();

    // Before verification, sign-in says so, and signs nobody in.
    const early = await post(signIn, "/auth/sign-in", { email, password: PASSWORD });
    expect(await early.json()).toEqual({ status: "email_unverified" });
    expect(cookieOf(early)).toBeNull();

    const token = await linkFor(email, "verify");
    // The button asks for the password of the sign-up.
    expect(await (await post(verifyEmail, "/auth/verify-email", { token })).json()).toMatchObject({ errors: [{ field: "password", reason: "required" }] });
    const verified = await post(verifyEmail, "/auth/verify-email", { token, password: PASSWORD });
    expect(verified.status).toBe(200);
    const cookie = cookieOf(verified)!;
    expect(verified.headers.getSetCookie()[0]).toMatch(/HttpOnly/i);
    expect(verified.headers.getSetCookie()[0]).toMatch(/Secure/i);
    expect(verified.headers.getSetCookie()[0]).toMatch(/SameSite=lax/i);
    // The prefix __Host- makes the browser refuse the cookie from a sibling subdomain or without Secure and Path=/.
    expect(verified.headers.getSetCookie()[0]).toMatch(/^__Host-session=[^;]+;.*Path=\/(;|$)/i);
    expect(verified.headers.getSetCookie()[0]).not.toMatch(/Domain=/i);
    // The link works once.
    expect(await (await post(verifyEmail, "/auth/verify-email", { token, password: PASSWORD })).json()).toMatchObject({ reason: "link_invalid" });

    const me = await account(cookie, "{ account { email fullName emailVerified isDemo hasPassword sessions { current } memberships { tenantSlug } } }");
    expect(me.data?.account).toEqual({ email, fullName: "Anna Lopez", emailVerified: true, isDemo: false, hasPassword: true, sessions: [{ current: true }], memberships: [] });

    const slug = uniqueSlug();
    expect((await account(cookie, "query($slug: String!) { slugAvailable(slug: $slug) }", { slug })).data?.slugAvailable).toBe(true);
    const made = await account(cookie, WORKSPACE, { input: workspaceInput(slug) });
    expect(made.data?.workspaceCreate).toEqual({ workspace: { slug, name: "Bright Home Services", url: `${APP}/t/${slug}` }, errors: [] });
    expect((await account(cookie, "query($slug: String!) { slugAvailable(slug: $slug) }", { slug })).data?.slugAvailable).toBe(false);

    const tenant = await owner.tenant.findUniqueOrThrow({ where: { slug } });
    expect(tenant.status).toBe("active");
    const roles = await owner.role.findMany({ where: { tenantId: tenant.id }, include: { permissions: true } });
    expect(roles.map((role) => role.key).sort()).toEqual(["admin", "finance", "hr", "operations", "owner", "specialist"]);
    expect(roles.find((role) => role.key === "owner")!.permissions.some((entry) => entry.permission === "billing.manage")).toBe(true);
    const [membership] = await owner.membership.findMany({ where: { tenantId: tenant.id } });
    expect(membership).toMatchObject({ email, status: "active", isOwner: true, roleId: roles.find((role) => role.key === "owner")!.id });
    expect(await owner.employee.findMany({ where: { tenantId: tenant.id } })).toEqual([expect.objectContaining({ fullName: "Anna Lopez", membershipId: membership.id })]);
    const [location] = await owner.location.findMany({ where: { tenantId: tenant.id } });
    // The address is asked for at creation (owner's decision on #234, 2026-12-19), so the first invoice does not stop on it.
    expect(location).toMatchObject({ name: "Main", address: { line1: "12 Main St", line2: null, city: "Chicago", region: "IL", postalCode: "60601", country: "US" }, timeZone: "America/Chicago" });
    expect((location.businessHours as { weekly: Record<string, unknown[]> }).weekly.mon).toEqual([{ from: "09:00", to: "17:00" }]);
    expect((location.businessHours as { weekly: Record<string, unknown[]> }).weekly.sat).toEqual([]);
    const terms = await owner.termsAcceptance.findMany({ where: { user: { email } } });
    expect(terms.map((row) => row.tenantId)).toEqual(expect.arrayContaining([null, tenant.id]));

    const companies = await account(cookie, "{ account { memberships { tenantSlug tenantName roleName status } } }");
    expect(companies.data?.account.memberships).toEqual([{ tenantSlug: slug, tenantName: "Bright Home Services", roleName: "Owner", status: "ACTIVE" }]);
    // The switch of companies in the top bar of every page asks for no role name; it costs no transaction per company.
    const ROLE_READ = /FROM "public"\."role"/;
    const { result: shell, count } = await countQueries(() => account(cookie, "{ account { id fullName memberships { id tenantSlug tenantName status } } }"));
    expect(shell.data?.account.memberships).toEqual([expect.objectContaining({ tenantSlug: slug, status: "ACTIVE" })]);
    expect(count.statements.filter((text) => ROLE_READ.test(text))).toEqual([]);
    const { count: withRoles } = await countQueries(() => account(cookie, "{ account { memberships { roleName } } }"));
    expect(withRoles.statements.filter((text) => ROLE_READ.test(text))).toHaveLength(1);

    // A new sign-in works, and sign-out ends the session.
    const again = await post(signIn, "/auth/sign-in", { email, password: PASSWORD });
    expect(await again.json()).toEqual({ status: "signed_in" });
    const second = cookieOf(again)!;
    const signedOut = await post(signOut, "/auth/sign-out", {}, { cookie: second });
    expect(signedOut.status).toBe(204);
    // The browser removes a __Host- cookie only with Secure and Path=/.
    const cleared = signedOut.headers.getSetCookie().find((value) => value.startsWith(`${SESSION_COOKIE}=;`));
    expect(cleared).toMatch(/Secure/i);
    expect(cleared).toMatch(/Path=\/(;|$)/i);
    expect((await account(second, "{ account { email } }")).errors?.[0].extensions?.code).toBe("UNAUTHENTICATED");
  });

  it("sends the menu's sign-out to sign-in on the host the browser is on, not the address the server listens on (#249)", async () => {
    const { cookie } = await verifiedLogin("signout-page");
    // Behind the load balancer the server sees its own address; a redirect there was blocked by form-action 'self'.
    const request = new Request("https://localhost:3000/auth/sign-out", { method: "POST", headers: { accept: "text/html", cookie: `${SESSION_COOKIE}=${cookie}` } });
    const answer = await signOut(request);
    expect(answer.status).toBe(303);
    expect(answer.headers.get("location")).toBe("/account/sign-in");
    expect((await account(cookie, "{ account { email } }")).errors?.[0].extensions?.code).toBe("UNAUTHENTICATED");
  });

  it("refuses a missing or foreign location address, an older version of the terms and a taken or reserved address", async () => {
    const { cookie } = await verifiedLogin("terms");
    const old = await account(cookie, WORKSPACE, { input: { ...workspaceInput(uniqueSlug()), acceptedTermsVersion: "2020-01" } });
    expect(old.data?.workspaceCreate.errors).toEqual([{ code: "VALIDATION", reason: "terms_old", field: ["input", "acceptedTermsVersion"] }]);
    const noAddress = await account(cookie, WORKSPACE, { input: { ...workspaceInput(uniqueSlug()), address: { ...ADDRESS, line1: " ", postalCode: "" } } });
    expect(noAddress.data?.workspaceCreate.errors).toEqual([
      { code: "VALIDATION", reason: "required", field: ["input", "address", "line1"] },
      { code: "VALIDATION", reason: "required", field: ["input", "address", "postalCode"] },
    ]);
    const abroad = await account(cookie, WORKSPACE, { input: { ...workspaceInput(uniqueSlug()), address: { ...ADDRESS, country: "CA" } } });
    expect(abroad.data?.workspaceCreate.errors).toEqual([{ code: "VALIDATION", reason: "country_mismatch", field: ["input", "address", "country"] }]);
    const reserved = await account(cookie, WORKSPACE, { input: workspaceInput("admin") });
    expect(reserved.data?.workspaceCreate.errors).toEqual([{ code: "VALIDATION", reason: "taken", field: ["input", "slug"] }]);
  });

  // #243: the phone and email of the company are optional at creation and become its settings.
  it("keeps the phone and email given at creation as settings of the company, and refuses wrong ones", async () => {
    const { cookie } = await verifiedLogin("contact");
    const wrong = await account(cookie, WORKSPACE, { input: { ...workspaceInput(uniqueSlug()), phone: "ask Anna", email: "anna@" } });
    expect(wrong.data?.workspaceCreate.errors).toEqual([
      { code: "VALIDATION", reason: "invalid", field: ["input", "phone"] },
      { code: "VALIDATION", reason: "invalid", field: ["input", "email"] },
    ]);
    const slug = uniqueSlug();
    const made = await account(cookie, WORKSPACE, { input: { ...workspaceInput(slug), phone: " (312) 555-0100 ", email: "office@bright.example" } });
    expect(made.data?.workspaceCreate.errors).toEqual([]);
    const tenant = await owner.tenant.findUniqueOrThrow({ where: { slug } });
    const settings = await owner.tenantSetting.findMany({ where: { tenantId: tenant.id }, select: { key: true, value: true }, orderBy: { key: "asc" } });
    expect(settings).toEqual([{ key: "company.contact", value: { phone: "(312) 555-0100", email: "office@bright.example" } }]);
    const none = uniqueSlug();
    expect((await account(cookie, WORKSPACE, { input: workspaceInput(none) })).data?.workspaceCreate.errors).toEqual([]);
    expect(await owner.tenantSetting.count({ where: { tenant: { slug: none } } })).toBe(0);
  });
});

describe("sign-up from another page (#169)", () => {
  /** The query of the confirm link sent to the address, or "" without one. */
  async function linkQuery(email: string): Promise<string> {
    await linkFor(email, "verify");
    const search = await fetch(`${mail.api}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
    const { messages } = (await search.json()) as { messages: { ID: string }[] };
    const { Text } = (await (await fetch(`${mail.api}/api/v1/message/${messages[0].ID}`)).json()) as { Text: string };
    return new RegExp(`${APP}/account/verify/[A-Za-z0-9_-]+(\\?next=\\S+)?`).exec(Text)?.[1] ?? "";
  }

  it("keeps the page to come back to in the confirm link, and only a page of the app", async () => {
    const back = uniqueEmail("back");
    expect((await post(signUp, "/auth/sign-up", { email: back, password: PASSWORD, full_name: "Ben Back", terms_version: TERMS_VERSION, next: "/t/alpha/orders?view=open" })).status).toBe(201);
    expect(await linkQuery(back)).toBe(`?next=${encodeURIComponent("/t/alpha/orders?view=open")}`);
    const elsewhere = uniqueEmail("away");
    expect((await post(signUp, "/auth/sign-up", { email: elsewhere, password: PASSWORD, full_name: "Ada Away", terms_version: TERMS_VERSION, next: "//evil.example/x" })).status).toBe(201);
    expect(await linkQuery(elsewhere)).toBe("");
  });
});

describe("creating a company", () => {
  it("allows 10 attempts per login in an hour", async () => {
    await insideOneWindow(HOUR_MS);
    const { cookie } = await verifiedLogin("many-companies");
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      expect((await account(cookie, WORKSPACE, { input: workspaceInput("admin") })).data?.workspaceCreate.errors).toEqual([{ code: "VALIDATION", reason: "taken", field: ["input", "slug"] }]);
    }
    const slug = uniqueSlug();
    const limited = await account(cookie, WORKSPACE, { input: workspaceInput(slug) });
    expect(limited.data?.workspaceCreate.errors).toEqual([{ code: "RATE_LIMITED", reason: "too_many_attempts", field: null }]);
    expect(await owner.tenant.count({ where: { slug } })).toBe(0);
  });

  it("needs the invitation code while sign-up is closed", async () => {
    const { cookie } = await verifiedLogin("closed");
    process.env.SIGN_UP_CODE = "spring-pilot-2027";
    try {
      for (const invitationCode of ["spring-pilot-2026", "spring", ""]) {
        const refused = await account(cookie, WORKSPACE, { input: { ...workspaceInput(uniqueSlug()), invitationCode } });
        expect(refused.data?.workspaceCreate.errors).toEqual([{ code: "VALIDATION", reason: invitationCode ? "invalid" : "required", field: ["input", "invitationCode"] }]);
      }
      const made = await account(cookie, WORKSPACE, { input: { ...workspaceInput(uniqueSlug()), invitationCode: "spring-pilot-2027" } });
      expect(made.data?.workspaceCreate.errors).toEqual([]);
    } finally {
      delete process.env.SIGN_UP_CODE;
    }
  });

  it("leaves no row behind if any part fails", async () => {
    const id = newId();
    const slug = uniqueSlug();
    const { email } = await verifiedLogin("rollback");
    const user = await owner.appUser.findUniqueOrThrow({ where: { email } });
    await expect(
      provisionCompany(
        { id, slug, legalName: "Broken", industry: "other", country: "US", timeZone: "UTC", currency: "USD" },
        {
          steps: {
            system: async (tx) => {
              await tx.termsAcceptance.create({ data: { id: newId(), userId: user.id, tenantId: id, document: "terms", documentVersion: TERMS_VERSION } });
            },
            company: async (scope) => {
              await scope.tx.role.create({ data: { id: newId(), tenantId: id, key: "owner", name: "Owner", isSystem: true } });
              throw new Error("The last step fails.");
            },
          },
        },
      ),
    ).rejects.toThrow("The last step fails.");
    expect(await owner.tenant.findUnique({ where: { id } })).toBeNull();
    expect(await owner.role.count({ where: { tenantId: id } })).toBe(0);
    expect(await owner.termsAcceptance.count({ where: { tenantId: id } })).toBe(0);
    expect(await owner.stateTransition.count({ where: { tenantId: id } })).toBe(0);
  });

  it("gives one company and one VALIDATION error on slug for two requests at the same time", async () => {
    const first = await verifiedLogin("race-a");
    const second = await verifiedLogin("race-b");
    const slug = uniqueSlug();
    const answers = await Promise.all([account(first.cookie, WORKSPACE, { input: workspaceInput(slug) }), account(second.cookie, WORKSPACE, { input: workspaceInput(slug) })]);
    // #14: an error of the request itself shows here with its message, not as a wrong count below.
    expect(answers.map((answer) => answer.errors)).toEqual([undefined, undefined]);
    const errors = answers.flatMap((answer) => answer.data?.workspaceCreate.errors ?? []);
    expect(answers.filter((answer) => answer.data?.workspaceCreate.workspace).length).toBe(1);
    expect(errors).toEqual([{ code: "VALIDATION", reason: "taken", field: ["input", "slug"] }]);
    expect(await owner.tenant.count({ where: { slug } })).toBe(1);
  });
});

describe("a known email", () => {
  it("cannot be taken over: who signs up first with another's email cannot sign in after the owner verified it", async () => {
    const email = uniqueEmail("victim");
    const attackerPassword = "the attacker's password";
    secrets.add(attackerPassword);
    await post(signUp, "/auth/sign-up", { email, password: attackerPassword, full_name: "Mallory", terms_version: TERMS_VERSION });
    const attackerLink = await linkFor(email, "verify");
    // The owner of the email signs up too: a new link is sent with the new name and password.
    await post(signUp, "/auth/sign-up", { email, password: PASSWORD, full_name: "Victoria", terms_version: TERMS_VERSION });
    // The old link stops working when the new one is made, as the email is sent.
    await waitForMails(email, 2);
    // The newest email has the new link; the older link no longer works.
    expect((await post(verifyEmail, "/auth/verify-email", { token: attackerLink, password: attackerPassword })).status).toBe(400);
    const search = await fetch(`${mail.api}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
    const { messages } = (await search.json()) as { messages: { ID: string }[] };
    const { Text } = (await (await fetch(`${mail.api}/api/v1/message/${messages[0].ID}`)).json()) as { Text: string };
    const ownerLink = /\/account\/verify\/([A-Za-z0-9_-]+)/.exec(Text)![1];
    secrets.add(ownerLink);
    expect((await post(verifyEmail, "/auth/verify-email", { token: ownerLink, password: PASSWORD })).status).toBe(200);

    expect((await post(signIn, "/auth/sign-in", { email, password: attackerPassword })).status).toBe(400);
    expect(await (await post(signIn, "/auth/sign-in", { email, password: PASSWORD })).json()).toEqual({ status: "signed_in" });
    expect((await owner.appUser.findUniqueOrThrow({ where: { email } })).fullName).toBe("Victoria");
  });

  it("cannot be taken over by a later sign-up: its link asks for the password of that sign-up", async () => {
    const email = uniqueEmail("later");
    const attackerPassword = "the attacker's later password";
    secrets.add(attackerPassword);
    await post(signUp, "/auth/sign-up", { email, password: PASSWORD, full_name: "Victoria", terms_version: TERMS_VERSION });
    // Sent before the next one, so the newest email in Mailpit has the newest link.
    await waitForMails(email, 1);
    // The attacker signs up again with the same email. The login keeps the password of the first sign-up.
    await post(signUp, "/auth/sign-up", { email, password: attackerPassword, full_name: "Mallory", terms_version: TERMS_VERSION });
    await waitForMails(email, 2);
    expect((await post(signIn, "/auth/sign-in", { email, password: attackerPassword })).status).toBe(400);
    // The owner of the email opens the newest link, which belongs to the attacker's sign-up, and types their password.
    const newest = await linkFor(email, "verify");
    const refused = await post(verifyEmail, "/auth/verify-email", { token: newest, password: PASSWORD });
    expect(await refused.json()).toMatchObject({ errors: [{ field: "password", reason: "wrong_password" }] });
    expect(cookieOf(refused)).toBeNull();
    // Nothing changed: the attacker's password does not work, and the email waits for confirmation.
    expect((await post(signIn, "/auth/sign-in", { email, password: attackerPassword })).status).toBe(400);
    expect(await (await post(signIn, "/auth/sign-in", { email, password: PASSWORD })).json()).toEqual({ status: "email_unverified" });
    const user = await owner.appUser.findUniqueOrThrow({ where: { email } });
    expect(user).toMatchObject({ fullName: "Victoria", emailVerifiedAt: null });
  });

  it("sets the name and password of the sign-up whose link is pressed", async () => {
    const email = uniqueEmail("second-try");
    const secondPassword = "the password of the second try";
    secrets.add(secondPassword);
    await post(signUp, "/auth/sign-up", { email, password: PASSWORD, full_name: "First Try", terms_version: TERMS_VERSION });
    await waitForMails(email, 1);
    await post(signUp, "/auth/sign-up", { email, password: secondPassword, full_name: "Second Try", terms_version: TERMS_VERSION });
    await waitForMails(email, 2);
    expect(await (await post(verifyEmail, "/auth/verify-email", { token: await linkFor(email, "verify"), password: secondPassword })).json()).toEqual({ status: "signed_in" });
    expect((await post(signIn, "/auth/sign-in", { email, password: PASSWORD })).status).toBe(400);
    expect(await (await post(signIn, "/auth/sign-in", { email, password: secondPassword })).json()).toEqual({ status: "signed_in" });
    expect((await owner.appUser.findUniqueOrThrow({ where: { email } })).fullName).toBe("Second Try");
  });

  it("keeps only the link of the newest sign-up, also when the emails are sent in the other order", async () => {
    const secondPassword = "the password of the newer sign-up";
    secrets.add(secondPassword);
    // Another worker holds the older email for a while. Every test file sends the waiting emails of the shared database,
    // so one may take the older email first; then the hold finds it taken, and the test starts again with a new email.
    let email = "";
    let older: { id: string } | undefined;
    for (let attempt = 1; attempt <= HOLD_TRIES && !older; attempt += 1) {
      email = uniqueEmail("order");
      await post(signUp, "/auth/sign-up", { email, password: PASSWORD, full_name: "Older", terms_version: TERMS_VERSION });
      const [message] = await owner.accountMessage.findMany({ where: { email } });
      expect(message, "the sign-up queued its email").toBeDefined();
      const held = await owner.accountMessage.updateMany({
        where: { id: message.id, sentAt: null, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date() } }] },
        data: { nextAttemptAt: new Date(Date.now() + 3_600_000) },
      });
      if (held.count === 1) older = message;
    }
    if (!older) throw new Error(`Another test sent the older email first in ${HOLD_TRIES} tries.`);
    await post(signUp, "/auth/sign-up", { email, password: secondPassword, full_name: "Newer", terms_version: TERMS_VERSION });
    const newerLink = await linkFor(email, "verify");
    await owner.accountMessage.update({ where: { id: older.id }, data: { nextAttemptAt: null } });
    await waitForMails(email, 2);
    const olderLink = await linkFor(email, "verify");
    expect(olderLink).not.toBe(newerLink);
    expect(await (await post(verifyEmail, "/auth/verify-email", { token: olderLink, password: PASSWORD })).json()).toMatchObject({ reason: "link_invalid" });
    expect((await post(verifyEmail, "/auth/verify-email", { token: newerLink, password: secondPassword })).status).toBe(200);
  });

  it("keeps the link of an older email when the newer one failed for good", async () => {
    const secondPassword = "the password of the failed sign-up";
    secrets.add(secondPassword);
    // As in the test above: the older email is held, so no other test file sends it before the newer one has failed.
    let email = "";
    let older: { id: string } | undefined;
    for (let attempt = 1; attempt <= HOLD_TRIES && !older; attempt += 1) {
      email = uniqueEmail("bounced");
      await post(signUp, "/auth/sign-up", { email, password: PASSWORD, full_name: "Older", terms_version: TERMS_VERSION });
      const [message] = await owner.accountMessage.findMany({ where: { email } });
      expect(message, "the sign-up queued its email").toBeDefined();
      const held = await owner.accountMessage.updateMany({
        where: { id: message.id, sentAt: null, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date() } }] },
        data: { nextAttemptAt: new Date(Date.now() + HOUR_MS) },
      });
      if (!held.count) continue;
      await post(signUp, "/auth/sign-up", { email, password: secondPassword, full_name: "Newer", terms_version: TERMS_VERSION });
      const failed = await owner.accountMessage.updateMany({ where: { email, id: { not: message.id }, sentAt: null }, data: { failedAt: new Date(), nextAttemptAt: null } });
      if (failed.count === 1) older = message;
    }
    if (!older) throw new Error(`Another test sent the emails first in ${HOLD_TRIES} tries.`);
    await owner.accountMessage.update({ where: { id: older.id }, data: { nextAttemptAt: null } });
    const link = await linkFor(email, "verify");
    expect(await (await post(verifyEmail, "/auth/verify-email", { token: link, password: PASSWORD })).json()).toEqual({ status: "signed_in" });
  });

  it("holds a claimed email for the whole lease from the clock, also when the round started earlier", async () => {
    // The round's time is older than one lease, so a hold measured from it would already be over.
    const roundStarted = () => new Date(Date.now() - 2 * ACCOUNT_MESSAGE_LEASE_MS);
    let hold: { until: Date; sentAt: number } | undefined;
    for (let attempt = 1; attempt <= HOLD_TRIES && !hold; attempt += 1) {
      const email = uniqueEmail("lease");
      await post(signUp, "/auth/sign-up", { email, password: PASSWORD, full_name: "Lease", terms_version: TERMS_VERSION });
      const watching: EmailSender = {
        close: () => sender.close(),
        async send(message) {
          if (message.to === email) {
            const row = await owner.accountMessage.findFirstOrThrow({ where: { email } });
            hold = { until: row.nextAttemptAt!, sentAt: Date.now() };
          }
          return sender.send(message);
        },
      };
      // Rounds until this email is sent, by this test or, then it starts again, by another test file.
      for (let round = 1; round <= MAIL_TRIES && !hold; round += 1) {
        await sendAccountMessages(roundStarted(), watching);
        if (await owner.accountMessage.count({ where: { email, sentAt: { not: null } } })) break;
      }
    }
    if (!hold) throw new Error(`Another test sent the email first in ${HOLD_TRIES} tries.`);
    expect(hold.until.getTime()).toBeGreaterThan(hold.sentAt + ACCOUNT_MESSAGE_LEASE_MS - MINUTE_MS);
  });

  it("answers like a new one once verified, and tells the owner of the email", async () => {
    const { email } = await verifiedLogin("known");
    const answer = await post(signUp, "/auth/sign-up", { email, password: "another long password", full_name: "Someone", terms_version: TERMS_VERSION });
    expect(answer.status).toBe(201);
    expect(await answer.json()).toEqual({ status: "email_unverified" });
    expect(await subjects(email)).toContain("You already have an account");
    expect(await (await post(signIn, "/auth/sign-in", { email, password: PASSWORD })).json()).toEqual({ status: "signed_in" });
  });
});

describe("sign-in", () => {
  it("answers the same for an unknown email and a wrong password, and limits wrong attempts per email and IP", async () => {
    await insideOneWindow(SIGN_IN_WINDOW_MINUTES * MINUTE_MS);
    const { email } = await verifiedLogin("limit");
    const ip = randomIp();
    const unknown = await post(signIn, "/auth/sign-in", { email: uniqueEmail("nobody"), password: PASSWORD }, { ip });
    const wrong = await post(signIn, "/auth/sign-in", { email, password: "not the password" }, { ip });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toEqual(await wrong.json());
    for (let attempt = 2; attempt <= 5; attempt += 1) expect((await post(signIn, "/auth/sign-in", { email, password: "not the password" }, { ip })).status).toBe(400);
    const limited = await post(signIn, "/auth/sign-in", { email, password: PASSWORD }, { ip });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    // Who guesses from one address cannot lock the owner out of the login.
    expect(await (await post(signIn, "/auth/sign-in", { email, password: PASSWORD }, { ip: randomIp() })).json()).toEqual({ status: "signed_in" });
  });

  it("limits wrong attempts per email from all addresses together at 50", async () => {
    await insideOneWindow(SIGN_IN_WINDOW_MINUTES * MINUTE_MS);
    const { email } = await verifiedLogin("spread");
    for (let attempt = 1; attempt <= 50; attempt += 1) expect((await post(signIn, "/auth/sign-in", { email, password: "not the password" })).status).toBe(400);
    expect((await post(signIn, "/auth/sign-in", { email, password: PASSWORD })).status).toBe(429);
  });

  it("sets the count of the email to zero after a correct sign-in", async () => {
    const { email } = await verifiedLogin("reset-count");
    const ip = randomIp();
    for (let attempt = 1; attempt <= 4; attempt += 1) await post(signIn, "/auth/sign-in", { email, password: "not the password" }, { ip });
    expect((await post(signIn, "/auth/sign-in", { email, password: PASSWORD }, { ip })).status).toBe(200);
    for (let attempt = 1; attempt <= 4; attempt += 1) expect((await post(signIn, "/auth/sign-in", { email, password: "not the password" }, { ip })).status).toBe(400);
  });

  it("checks at most 5 passwords of an email when many requests come at the same time", async () => {
    const { email } = await verifiedLogin("parallel");
    const ip = randomIp();
    const answers = await Promise.all(Array.from({ length: 20 }, () => post(signIn, "/auth/sign-in", { email, password: "not the password" }, { ip })));
    const statuses = answers.map((answer) => answer.status).sort();
    expect(statuses.filter((status) => status === 400)).toHaveLength(5);
    expect(statuses.filter((status) => status === 429)).toHaveLength(15);
  });

  it("does not count a correct sign-in against the IP", async () => {
    const { email } = await verifiedLogin("office");
    const ip = randomIp();
    expect((await post(signIn, "/auth/sign-in", { email, password: PASSWORD }, { ip })).status).toBe(200);
    expect((await owner.rateLimit.findMany({ where: { key: `sign-in:ip:${ip}` } })).map((row) => row.attempts)).toEqual([0]);
  });

  it("refuses a POST with an Origin that is not ours", async () => {
    const answer = await post(signIn, "/auth/sign-in", { email: uniqueEmail("x"), password: PASSWORD }, { origin: "https://evil.example" });
    expect(answer.status).toBe(403);
    expect((await post(signIn, "/auth/sign-in", { email: uniqueEmail("x"), password: PASSWORD }, { origin: APP })).status).toBe(400);
  });
});

describe("limits per IP", () => {
  it("allow 50 wrong sign-ins and 20 sign-ups per address of the load balancer", async () => {
    // Limits count in fixed windows: attempts that straddle the turn of one split, and the 51st passed once on CI.
    await insideOneWindow(SIGN_IN_WINDOW_MINUTES * MINUTE_MS);
    await insideOneWindow(HOUR_MS);
    const ip = `203.0.113.${Math.floor(Math.random() * 250) + 1}`;
    for (let attempt = 1; attempt <= 50; attempt += 1) await post(signIn, "/auth/sign-in", { email: uniqueEmail(`ip${attempt}`), password: "not the password" }, { ip });
    expect((await post(signIn, "/auth/sign-in", { email: uniqueEmail("ip-last"), password: "not the password" }, { ip })).status).toBe(429);
    // The address is the last entry of X-Forwarded-For: another one there is another person.
    expect((await post(signIn, "/auth/sign-in", { email: uniqueEmail("ip-other"), password: "not the password" }, { ip: "203.0.113.251" })).status).toBe(400);

    const signUpIp = `198.18.0.${Math.floor(Math.random() * 250) + 1}`;
    const body = (n: number) => ({ email: uniqueEmail(`up${n}`), password: PASSWORD, full_name: "Many", terms_version: TERMS_VERSION });
    for (let n = 1; n <= 20; n += 1) expect((await post(signUp, "/auth/sign-up", body(n), { ip: signUpIp })).status).toBe(201);
    expect((await post(signUp, "/auth/sign-up", body(21), { ip: signUpIp })).status).toBe(429);
  });

  it("allow 20 requests for a reset link and 20 for a new verification link per address in an hour", async () => {
    await insideOneWindow(HOUR_MS);
    for (const [handler, path] of [[forgotPassword, "/auth/password/forgot"], [resendVerification, "/auth/verify-email/resend"]] as const) {
      const ip = randomIp();
      for (let n = 1; n <= 20; n += 1) expect((await post(handler, path, { email: uniqueEmail(`ask${n}`) }, { ip })).status).toBe(202);
      const limited = await post(handler, path, { email: uniqueEmail("ask-last") }, { ip });
      expect(limited.status).toBe(429);
      expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    }
  });

  it("count requests without an address under one shared key, so a missing address skips no limit", async () => {
    await insideOneWindow(HOUR_MS);
    const body = (n: number) => ({ email: uniqueEmail(`noip${n}`), password: PASSWORD, full_name: "Nobody Known", terms_version: TERMS_VERSION });
    for (let n = 1; n <= 20; n += 1) expect((await post(signUp, "/auth/sign-up", body(n), { ip: null })).status).toBe(201);
    expect((await post(signUp, "/auth/sign-up", body(21), { ip: null })).status).toBe(429);
  });
});

describe("sessions", () => {
  it("save the time of last use at most every 5 minutes, and end after 12 hours without use", async () => {
    const { email, cookie } = await verifiedLogin("idle");
    const user = await owner.appUser.findUniqueOrThrow({ where: { email } });
    const seen = async () => (await owner.userSession.findFirstOrThrow({ where: { subjectId: user.id, endedAt: null } })).lastSeenAt.getTime();
    const start = await seen();
    expect(await sessionOfToken(cookie, new Date(start + 4 * 60_000))).not.toBeNull();
    expect(await seen()).toBe(start);
    expect(await sessionOfToken(cookie, new Date(start + 6 * 60_000))).not.toBeNull();
    expect(await seen()).toBe(start + 6 * 60_000);
    expect(await sessionOfToken(cookie, new Date(start + 6 * 60_000 + 12 * 3_600_000 + 1))).toBeNull();
  });
});

describe("passwords", () => {
  it("are reset by the link, which ends all sessions and tells the address; forgot always answers 202", async () => {
    const { email, cookie } = await verifiedLogin("forgot");
    expect((await post(forgotPassword, "/auth/password/forgot", { email: uniqueEmail("nobody") })).status).toBe(202);
    expect((await post(forgotPassword, "/auth/password/forgot", { email })).status).toBe(202);
    const token = await linkFor(email, "reset");
    const newPassword = "a brand new password";
    secrets.add(newPassword);
    const reset = await post(resetPassword, "/auth/password/reset", { token, password: newPassword });
    expect(await reset.json()).toEqual({ status: "signed_in" });
    expect(cookieOf(reset)).not.toBeNull();
    expect((await account(cookie, "{ account { email } }")).errors?.[0].extensions?.code).toBe("UNAUTHENTICATED");
    expect(await subjects(email)).toContain("Your password was changed");
    expect((await post(signIn, "/auth/sign-in", { email, password: PASSWORD })).status).toBe(400);
  });

  it("are not hashed for a link that does not work, so a made-up link costs no Argon2id", async () => {
    const hashing = vi.spyOn(passwords, "hashPassword");
    try {
      const reset = await post(resetPassword, "/auth/password/reset", { token: "made-up", password: "a long enough new password" });
      expect(await reset.json()).toMatchObject({ reason: "link_invalid" });
      expect(hashing).not.toHaveBeenCalled();
    } finally {
      hashing.mockRestore();
    }
  });

  it("when changed, end a link for a new password that was sent before", async () => {
    const { email, cookie } = await verifiedLogin("change-ends-link");
    expect((await post(forgotPassword, "/auth/password/forgot", { email })).status).toBe(202);
    const token = await linkFor(email, "reset");
    const CHANGE = `mutation($current: String, $new: String!) { passwordChange(current: $current, new: $new) { errors { reason } } }`;
    secrets.add("the password after the change");
    expect((await account(cookie, CHANGE, { current: PASSWORD, new: "the password after the change" })).data?.passwordChange.errors).toEqual([]);
    secrets.add("the password of whoever reads the mail");
    const reset = await post(resetPassword, "/auth/password/reset", { token, password: "the password of whoever reads the mail" });
    expect(await reset.json()).toMatchObject({ reason: "link_invalid" });
  });

  it("are changed with the current one, which ends the other sessions", async () => {
    const { email, cookie } = await verifiedLogin("change");
    const other = cookieOf(await post(signIn, "/auth/sign-in", { email, password: PASSWORD }))!;
    const CHANGE = `mutation($current: String, $new: String!) { passwordChange(current: $current, new: $new) { account { email } errors { reason field } } }`;
    expect((await account(cookie, CHANGE, { current: "wrong", new: "a changed long password" })).data?.passwordChange.errors).toEqual([{ reason: "invalid", field: ["current"] }]);
    secrets.add("a changed long password");
    expect((await account(cookie, CHANGE, { current: PASSWORD, new: "a changed long password" })).data?.passwordChange.errors).toEqual([]);
    expect((await account(other, "{ account { email } }")).errors?.[0].extensions?.code).toBe("UNAUTHENTICATED");
    expect((await account(cookie, "{ account { email } }")).data?.account.email).toBe(email);
  });
});

describe("wrong current passwords", () => {
  it("are limited to 5 per login in 15 minutes when the password is changed", async () => {
    await insideOneWindow(SIGN_IN_WINDOW_MINUTES * MINUTE_MS);
    const { cookie } = await verifiedLogin("guess-change");
    const CHANGE = `mutation($current: String, $new: String!) { passwordChange(current: $current, new: $new) { errors { code reason field details } } }`;
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect((await account(cookie, CHANGE, { current: "not the password", new: "a changed long password" })).data?.passwordChange.errors).toEqual([
        { code: "VALIDATION", reason: "invalid", field: ["current"], details: null },
      ]);
    }
    const [limited] = (await account(cookie, CHANGE, { current: PASSWORD, new: "a changed long password" })).data?.passwordChange.errors;
    expect(limited).toMatchObject({ code: "RATE_LIMITED", reason: "too_many_attempts", field: null });
    expect(limited.details.minutes).toBeGreaterThan(0);
  });
});

describe("a new email", () => {
  it("becomes active after the button behind its link, and the old address is told", async () => {
    const { email, cookie } = await verifiedLogin("move");
    const newEmail = uniqueEmail("moved");
    const CHANGE = `mutation($e: String!, $current: String) { emailChange(newEmail: $e, current: $current) { errors { reason field } } }`;
    // A stolen session alone cannot move the login to another address.
    expect((await account(cookie, CHANGE, { e: newEmail })).data?.emailChange.errors).toEqual([{ reason: "invalid", field: ["current"] }]);
    expect((await account(cookie, CHANGE, { e: newEmail, current: "not the password" })).data?.emailChange.errors).toEqual([{ reason: "invalid", field: ["current"] }]);
    expect(await owner.accountMessage.count({ where: { email: newEmail } })).toBe(0);
    const change = await account(cookie, CHANGE, { e: newEmail, current: PASSWORD });
    expect(change.data?.emailChange.errors).toEqual([]);
    expect((await account(cookie, "{ account { email } }")).data?.account.email).toBe(email);
    expect((await post(verifyEmail, "/auth/verify-email", { token: await linkFor(newEmail, "verify") })).status).toBe(200);
    expect((await account(cookie, "{ account { email } }")).data?.account.email).toBe(newEmail);
    expect(await subjects(email)).toContain("Your email was changed");
  });

  it("answers that the link no longer works when a sign-up takes the new address at the same moment", async () => {
    const { cookie } = await verifiedLogin("race");
    const newEmail = uniqueEmail("raced");
    const CHANGE = `mutation($e: String!, $current: String) { emailChange(newEmail: $e, current: $current) { errors { reason } } }`;
    expect((await account(cookie, CHANGE, { e: newEmail, current: PASSWORD })).data?.emailChange.errors).toEqual([]);
    const token = await linkFor(newEmail, "verify");
    // The sign-up writes the address but has not committed: the check of the link finds it free, and its update waits.
    const { verified } = await owner.$transaction(async (tx) => {
      await tx.appUser.create({ data: { id: newId(), email: newEmail, fullName: "Signed Up" } });
      const verifying = post(verifyEmail, "/auth/verify-email", { token });
      await waitForLockWait();
      // In an object, so the commit does not wait for the answer, which waits for the commit.
      return { verified: verifying };
    });
    const answer = await verified;
    expect(answer.status).toBe(400);
    expect(await answer.json()).toMatchObject({ reason: "link_invalid" });
  });
});

describe("emails with links", () => {
  it("stay within 3 per address in an hour, with the same answer", async () => {
    const { email } = await verifiedLogin("many");
    for (let attempt = 1; attempt <= 5; attempt += 1) expect((await post(forgotPassword, "/auth/password/forgot", { email })).status).toBe(202);
    // The verify link of the sign-up counts too.
    expect(await owner.accountMessage.count({ where: { email, template: { in: ["verify-email", "reset-password"] } } })).toBe(3);
  });
});

describe("emails that anyone can cause", () => {
  it("count \"already registered\" within the 3 emails per address in an hour", async () => {
    const { email } = await verifiedLogin("flooded");
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect((await post(signUp, "/auth/sign-up", { email, password: "another long password", full_name: "Someone", terms_version: TERMS_VERSION })).status).toBe(201);
    }
    expect(await owner.accountMessage.count({ where: { email } })).toBe(3);
  });

  it("allow 5 email changes per login in an hour", async () => {
    await insideOneWindow(HOUR_MS);
    const { cookie } = await verifiedLogin("mover");
    const CHANGE = `mutation($e: String!, $current: String) { emailChange(newEmail: $e, current: $current) { errors { code reason } } }`;
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect((await account(cookie, CHANGE, { e: uniqueEmail(`target${attempt}`), current: PASSWORD })).data?.emailChange.errors).toEqual([]);
    }
    const target = uniqueEmail("target-last");
    expect((await account(cookie, CHANGE, { e: target, current: PASSWORD })).data?.emailChange.errors).toEqual([{ code: "RATE_LIMITED", reason: "too_many_attempts" }]);
    expect(await owner.accountMessage.count({ where: { email: target } })).toBe(0);
  });
});

describe("the identity tables", () => {
  it("hold no password, link or session token in readable form", async () => {
    await verifiedLogin("last");
    const tables = ["app_user", "auth_identity", "auth_token", "user_session", "account_message", "terms_acceptance", "rate_limit"];
    const dump = (await Promise.all(tables.map((table) => owner.$queryRawUnsafe<unknown[]>(`select * from "${table}"`)))).map((rows) => JSON.stringify(rows)).join("\n");
    expect(secrets.size).toBeGreaterThan(10);
    expect([...secrets].filter((secret) => dump.includes(secret))).toEqual([]);
  });
});
