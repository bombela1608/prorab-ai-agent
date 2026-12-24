import {
  getNamedType,
  isEnumType,
  isInputObjectType,
  isListType,
  isNonNullType,
  isObjectType,
  isScalarType,
  type GraphQLField,
  type GraphQLInputType,
  type GraphQLOutputType,
} from "graphql";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { POST as confirmRoute } from "@/app/auth/magic-link/confirm/route";
import { POST as magicLinkRoute } from "@/app/auth/magic-link/route";
import { POST as signOutRoute } from "@/app/auth/sign-out/route";
import { saveCustomer } from "@/modules/crm/commands";
import { mergeCustomers } from "@/modules/crm/merge";
import { hashToken } from "@/modules/identity/secrets";
import { executeCommand, IDEMPOTENCY_KEY_HEADER } from "@/platform/commands";
import { createDatabase } from "@/platform/db";
import { emailSender } from "@/platform/email";
import type { FakeEmailSender } from "@/platform/email/fake";
import { portalGraphQL, staffGraphQL } from "@/platform/graphql/endpoints";
import { portalSchema } from "@/platform/graphql/portal/schema";
import { platformUrl } from "@/platform/hosts";
import { newId } from "@/platform/ids";
import { withoutLinkToken } from "@/platform/links";
import { SIGN_IN_PAGES_SOURCE } from "@/platform/links/paths";
import { DAY_MS, MINUTE_MS } from "@/platform/time/units";
import nextConfig from "../../../next.config";
import { createdWith } from "../../../test/history";
import { contextOf, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { digestMatches } from "./digest";
import { sendSignInEmail } from "./email";
import { CONFIRMS_PER_IP_MINUTE, PORTAL_BROWSER_COOKIE, PORTAL_SESSION_COOKIE, PORTAL_SESSION_IDLE_DAYS, SIGN_IN_CODE_ATTEMPTS, SIGN_IN_LINK_MINUTES } from "./rules";
import { authenticatePortal } from "./sessions";
import { requestSignIn } from "./sign-in";

// PILOT-B7 part 1: customers sign in to the portal of a company with a link or a code, and read and change only their
// own records. Done when 1, 2, 3, 4 and 7.

// Emails go to the fake sender in memory: nothing reaches a real address.
process.env.EMAIL_ADAPTER = "fake";
process.env.FILES_ADAPTER = "fake";

const owner = createDatabase(inject("ownerDatabaseUrl"));
const TERMS = "2026-12-01";

let founder: TestLogin;
let alpha: { id: string; slug: string };
let beta: { id: string; slug: string };
let locationId: string;
/** Records of another customer of alpha, which the signed-in customer must never reach. */
const others: Record<string, string> = {};
let otherName: string;

const hostOf = (slug: string) => `${slug}.${platformUrl().host}`;
let addresses = 0;
/** Each request its own address, so the limits per IP of one test do not reach another. */
const nextAddress = () => `203.0.113.${++addresses % 250}`;
const uniqueEmail = (name: string) => `${name}-${newId()}@customer.example`;

type Cookies = Record<string, string>;

function cookiesOf(response: Response, into: Cookies = {}): Cookies {
  for (const line of response.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const split = pair.indexOf("=");
    const name = pair.slice(0, split);
    const value = pair.slice(split + 1);
    if (value) into[name] = decodeURIComponent(value);
    else delete into[name];
  }
  return into;
}

const cookieHeader = (cookies: Cookies) => Object.entries(cookies).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("; ");

function post(slug: string, path: string, body: unknown, cookies: Cookies = {}, ip = nextAddress()): Request {
  return new Request(`https://${hostOf(slug)}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", host: hostOf(slug), "X-Forwarded-For": ip, cookie: cookieHeader(cookies) },
    body: JSON.stringify(body),
  });
}

/** Asks for a link and sends its email at once, as the worker does. Returns the email and the cookies of the browser. */
async function askForLink(slug: string, email: string, cookies: Cookies = {}) {
  const response = await magicLinkRoute(post(slug, "/auth/magic-link", { email }, cookies));
  expect(response.status).toBe(202);
  cookiesOf(response, cookies);
  const message = await owner.accountMessage.findFirst({ where: { email, template: "customer-sign-in", sentAt: null }, orderBy: { createdAt: "desc" } });
  if (!message) return { cookies, sent: null };
  // Sent here and marked, so a worker of another test file does not send it again with a new code.
  await owner.accountMessage.update({ where: { id: message.id }, data: { sentAt: new Date() } });
  const payload = message.payload as { tenantId: string; slug: string };
  const before = (emailSender() as FakeEmailSender).sent.length;
  await sendSignInEmail({ tokenId: message.id, email, tenantId: payload.tenantId, slug: payload.slug }, new Date());
  const sent = (emailSender() as FakeEmailSender).sent.slice(before).find((item) => item.to === email)!;
  return { cookies, sent, code: sent.subject.match(/(\d{6})$/)![1], token: sent.text.match(/\/sign-in#([\w-]+)/)![1], link: sent.text.match(/(https?:\/\/\S+\/sign-in\S*)/)![1] };
}

const confirm = (slug: string, body: Record<string, unknown>, cookies: Cookies = {}) => confirmRoute(post(slug, "/auth/magic-link/confirm", { terms_version: TERMS, ...body }, cookies));

/** Signs a customer in with the link of the email. Returns the cookies of the session. */
async function signIn(slug: string, email: string, name = "Casey Customer"): Promise<Cookies> {
  const link = await askForLink(slug, email);
  const response = await confirm(slug, { token: link.token, display_name: name });
  expect(response.status).toBe(200);
  return cookiesOf(response, {});
}

type Answer = { data?: Record<string, any> | null; errors?: { message: string; extensions?: { code?: string } }[] }; // eslint-disable-line @typescript-eslint/no-explicit-any

async function portal(slug: string, cookies: Cookies, query: string, variables: Record<string, unknown> = {}): Promise<Answer> {
  const request = new Request(`http://${hostOf(slug)}/portal/graphql`, {
    method: "POST",
    headers: { "Content-Type": "application/json", host: hostOf(slug), "X-Forwarded-For": nextAddress(), [IDEMPOTENCY_KEY_HEADER]: newId(), cookie: cookieHeader(cookies) },
    body: JSON.stringify({ query, variables }),
  });
  return (await portalGraphQL(request)).json();
}

async function customerWithEmail(tenantId: string, name: string, email: string | null): Promise<string> {
  const id = newId();
  await owner.customer.create({ data: { id, tenantId, displayName: name } });
  if (email) await owner.customerContact.create({ data: { id: newId(), tenantId, customerId: id, kind: "email", value: email, valueNormalized: email, isPrimary: true } });
  return id;
}

/** An order with one line and a booked visit, an open invoice, a sent quote and an address of a customer. */
async function recordsOf(tenantId: string, customerId: string) {
  const ids = { order: newId(), visit: newId(), invoice: newId(), quote: newId(), address: newId() };
  const number = ids.order.slice(-6);
  await owner.customerAddress.create({ data: { id: ids.address, tenantId, customerId, address: { line1: "1 Main St", city: "Austin", region: "TX", postalCode: "78701", country: "US" } } });
  await createdWith(owner, { tenantId, entityType: "sales_order", id: ids.order, status: "confirmed" }, owner.salesOrder.create({
    data: { id: ids.order, tenantId, number: `SO-${number}`, customerId, locationId, status: "confirmed", subtotal: BigInt(10_000), taxTotal: BigInt(0), total: BigInt(10_000), currency: "USD", createdByType: "system" },
  }));
  await owner.orderLine.create({ data: { id: newId(), tenantId, orderId: ids.order, position: 1, description: "Drain cleaning", quantity: 1, unitPrice: BigInt(10_000), total: BigInt(10_000), fulfilment: "appointment" } });
  const startsAt = new Date(Date.now() + DAY_MS);
  await createdWith(owner, { tenantId, entityType: "appointment", id: ids.visit, status: "scheduled" }, owner.appointment.create({
    data: { id: ids.visit, tenantId, orderId: ids.order, kind: "on_premises", status: "scheduled", startsAt, endsAt: new Date(startsAt.getTime() + 60 * MINUTE_MS), locationId },
  }));
  await createdWith(owner, { tenantId, entityType: "invoice", id: ids.invoice, status: "open" }, owner.invoice.create({
    data: { id: ids.invoice, tenantId, number: `INV-${number}`, customerId, kind: "final", status: "open", subtotal: BigInt(10_000), taxTotal: BigInt(0), total: BigInt(10_000), balance: BigInt(10_000), currency: "USD" },
  }));
  await createdWith(owner, { tenantId, entityType: "quote", id: ids.quote, status: "sent" }, owner.quote.create({
    data: { id: ids.quote, tenantId, number: `Q-${number}`, customerId, locationId, status: "sent", validUntil: new Date(Date.now() + 30 * DAY_MS), subtotal: BigInt(10_000), taxTotal: BigInt(0), total: BigInt(10_000), currency: "USD", createdByType: "system", sentAt: new Date() },
  }));
  return ids;
}

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Pia Portal");
  alpha = await createStaffCompany(owner, founder);
  beta = await createStaffCompany(owner, await createLogin(owner, "Bo Beta"));
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: alpha.id } })).id;
  otherName = `Olivia Other ${newId().slice(0, 8)}`;
  const otherId = await customerWithEmail(alpha.id, otherName, null);
  Object.assign(others, { customer: otherId }, await recordsOf(alpha.id, otherId));
});

describe("asking for a link", () => {
  it("emails a link and a code from the company to a new address, and answers 202", async () => {
    const email = uniqueEmail("new");
    const { sent, code, token, cookies, link } = await askForLink(alpha.slug, email);
    expect(sent!.subject).toMatch(/^Your code for .+: \d{6}$/);
    expect(sent!.text).toContain(code);
    expect(link).toBe(`${platformUrl().protocol}//${hostOf(alpha.slug)}/sign-in#${token}`);
    expect(cookies[PORTAL_BROWSER_COOKIE]).toBeTruthy();
    // Only hashes are stored.
    const row = await owner.authToken.findFirstOrThrow({ where: { email, tenantId: alpha.id } });
    expect([row.tokenHash, row.codeHash]).not.toContain(token);
    expect(row.codeHash).not.toBe(code);
  });

  // Review of #662: the token never reaches a log or a Referer.
  it("puts the token of the link in the fragment, not in the path or the query, and the page sends no Referer", async () => {
    const { token, link } = await askForLink(alpha.slug, uniqueEmail("fragment"));
    const url = new URL(link!);
    expect(url.pathname).toBe("/sign-in");
    expect(url.search).toBe("");
    expect(url.hash).toBe(`#${token}`);
    expect(`${url.pathname}${url.search}`).not.toContain(token!);
    const rules = await nextConfig.headers!();
    expect(rules.find((rule) => rule.source === SIGN_IN_PAGES_SOURCE)?.headers).toEqual([{ key: "Referrer-Policy", value: "no-referrer" }]);
    // A token put into the path by mistake is still taken out of log lines.
    expect(withoutLinkToken(`GET /sign-in/${token!} 404`)).toBe("GET /sign-in/[token] 404");
  });

  // Review of #662: a copy of the database gives no live code, because 6 digits under plain SHA-256 are found at once.
  it("stores the code and the browser mark as an HMAC with the signing key", async () => {
    const email = uniqueEmail("keyed");
    const { code, cookies } = await askForLink(alpha.slug, email);
    const row = await owner.authToken.findFirstOrThrow({ where: { email, tenantId: alpha.id } });
    expect(row.codeHash).not.toBe(hashToken(code!));
    expect(row.browserHash).not.toBe(hashToken(cookies[PORTAL_BROWSER_COOKIE]));
    expect(digestMatches(row.codeHash, code!)).toBe(true);
    const otherKey = [{ id: row.codeHash!.split(":")[0], secret: Buffer.from("another key of 32 bytes, unknown") }];
    expect(digestMatches(row.codeHash, code!, otherKey)).toBe(false);
  });

  it("answers the same for a disabled login and sends nothing", async () => {
    const email = uniqueEmail("gone");
    const customerId = await customerWithEmail(alpha.id, "Gone Customer", email);
    await owner.customerAccount.create({ data: { id: newId(), tenantId: alpha.id, customerId, email, termsVersion: TERMS, termsAcceptedAt: new Date(), disabledAt: new Date() } });
    const { sent } = await askForLink(alpha.slug, email);
    expect(sent).toBeNull();
  });

  it("sends at most 3 emails to an address in an hour, and still answers 202", async () => {
    const email = uniqueEmail("many");
    for (let i = 0; i < 3; i++) expect((await askForLink(alpha.slug, email)).sent).not.toBeNull();
    expect((await askForLink(alpha.slug, email)).sent).toBeNull();
  });

  it("answers 429 after 20 requests from one address in an hour", async () => {
    const ip = `198.18.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) statuses.push((await magicLinkRoute(post(alpha.slug, "/auth/magic-link", { email: uniqueEmail("ip") }, {}, ip))).status);
    expect(statuses.slice(0, 20).every((status) => status === 202)).toBe(true);
    expect(statuses[20]).toBe(429);
  });

  it("answers 404 on a host that is no company, as the application", async () => {
    const request = new Request("https://app.example/auth/magic-link", { method: "POST", headers: { host: platformUrl().host }, body: "{}" });
    expect((await magicLinkRoute(request)).status).toBe(404);
  });

  // Done when 3.
  it("takes the same time for a known and an unknown address, within 50 ms on average", async () => {
    const ROUNDS = 10;
    const timed = async (email: string) => {
      const started = performance.now();
      await requestSignIn({ email }, { slug: alpha.slug, ip: nextAddress(), browser: null, device: "Test" });
      return performance.now() - started;
    };
    let known = 0;
    let unknown = 0;
    for (let i = 0; i < ROUNDS; i++) {
      const email = uniqueEmail("timed");
      const customerId = await customerWithEmail(alpha.id, "Timed Customer", email);
      await owner.customerAccount.create({ data: { id: newId(), tenantId: alpha.id, customerId, email, termsVersion: TERMS, termsAcceptedAt: new Date() } });
      known += await timed(email);
      unknown += await timed(uniqueEmail("unknown"));
    }
    expect(Math.abs(known - unknown) / ROUNDS).toBeLessThan(50);
  });
});

describe("signing in", () => {
  it("asks a new customer for a name, keeps the link, then signs in and makes the customer", async () => {
    const email = uniqueEmail("fresh");
    const { token } = await askForLink(alpha.slug, email);
    const nameless = await confirm(alpha.slug, { token });
    expect(nameless.status).toBe(400);
    expect(await nameless.json()).toMatchObject({ code: "VALIDATION", errors: [{ field: "display_name" }] });
    const signed = await confirm(alpha.slug, { token, display_name: "Fran Fresh" });
    expect(signed.status).toBe(200);
    expect(await signed.json()).toEqual({ status: "signed_in" });
    expect(cookiesOf(signed)[PORTAL_SESSION_COOKIE]).toBeTruthy();
    const account = await owner.customerAccount.findUniqueOrThrow({ where: { tenantId_email: { tenantId: alpha.id, email } }, include: { customer: true } });
    expect([account.customer.displayName, account.termsVersion]).toEqual(["Fran Fresh", TERMS]);
    // Used once: the link and its code end together.
    expect((await confirm(alpha.slug, { token, display_name: "Fran Fresh" })).status).toBe(400);
  });

  it("joins the login to the one customer with the email", async () => {
    const email = uniqueEmail("known");
    const customerId = await customerWithEmail(alpha.id, "Kim Known", email);
    const { token } = await askForLink(alpha.slug, email);
    expect((await confirm(alpha.slug, { token })).status).toBe(200);
    expect((await owner.customerAccount.findUniqueOrThrow({ where: { tenantId_email: { tenantId: alpha.id, email } } })).customerId).toBe(customerId);
  });

  it("makes a new customer and a task to merge when several customers have the email", async () => {
    const email = uniqueEmail("twice");
    await customerWithEmail(alpha.id, "Twin One", email);
    await customerWithEmail(alpha.id, "Twin Two", email);
    const { token } = await askForLink(alpha.slug, email);
    expect((await confirm(alpha.slug, { token, display_name: "Twin Three" })).status).toBe(200);
    const account = await owner.customerAccount.findUniqueOrThrow({ where: { tenantId_email: { tenantId: alpha.id, email } } });
    expect(await owner.task.count({ where: { tenantId: alpha.id, subjectType: "customer", subjectId: account.customerId } })).toBe(1);
  });

  it("signs in with the code only in the browser that asked for it", async () => {
    const email = uniqueEmail("code");
    const { code, cookies } = await askForLink(alpha.slug, email);
    expect((await confirm(alpha.slug, { email, code, display_name: "Cody Code" }, {})).status).toBe(400);
    expect((await confirm(alpha.slug, { email, code, display_name: "Cody Code" }, cookies)).status).toBe(200);
  });

  // Done when 4.
  it("refuses the code after 5 wrong attempts, also when the next one is right", async () => {
    const email = uniqueEmail("guess");
    const { code, cookies } = await askForLink(alpha.slug, email);
    const wrong = code === "000000" ? "000001" : "000000";
    for (let i = 0; i < SIGN_IN_CODE_ATTEMPTS; i++) expect((await confirm(alpha.slug, { email, code: wrong, display_name: "Gus Guess" }, cookies)).status).toBe(400);
    const right = await confirm(alpha.slug, { email, code, display_name: "Gus Guess" }, cookies);
    expect(right.status).toBe(400);
    expect(await right.json()).toMatchObject({ reason: "code_invalid" });
  });

  // Review of #662: the link and the code are one, and work once.
  it("takes the link once, and then neither the link nor the code works", async () => {
    const email = uniqueEmail("once");
    const { token, code, cookies } = await askForLink(alpha.slug, email);
    expect((await confirm(alpha.slug, { token, display_name: "Una Once" })).status).toBe(200);
    for (const body of [{ token }, { email, code }]) {
      const again = await confirm(alpha.slug, { ...body, display_name: "Una Once" }, cookies);
      expect(again.status).toBe(400);
      expect(await again.json()).toMatchObject({ reason: "code_invalid" });
    }
  });

  it("takes the code once, and then neither the code nor the link works", async () => {
    const email = uniqueEmail("twice");
    const { token, code, cookies } = await askForLink(alpha.slug, email);
    expect((await confirm(alpha.slug, { email, code, display_name: "Tom Twice" }, cookies)).status).toBe(200);
    for (const body of [{ email, code }, { token }]) {
      const again = await confirm(alpha.slug, { ...body, display_name: "Tom Twice" }, cookies);
      expect(again.status).toBe(400);
      expect(await again.json()).toMatchObject({ reason: "code_invalid" });
    }
  });

  // Review of #662.
  it("answers 429 after 60 confirmations from one IP in a minute", async () => {
    const ip = `198.19.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
    const statuses: number[] = [];
    // The window is a minute of the clock: if the test crosses into the next one, the count starts again, so it goes on
    // until the limit answers, at most two windows long.
    for (let i = 0; i <= 2 * CONFIRMS_PER_IP_MINUTE && !statuses.includes(429); i++) {
      statuses.push((await confirmRoute(post(alpha.slug, "/auth/magic-link/confirm", { terms_version: TERMS, token: `guess-${i}` }, {}, ip))).status);
    }
    expect(statuses.at(-1)).toBe(429);
    expect(statuses.length).toBeGreaterThan(CONFIRMS_PER_IP_MINUTE);
    expect(statuses.slice(0, -1).every((status) => status === 400)).toBe(true);
  });

  it("refuses a link after 15 minutes", async () => {
    const email = uniqueEmail("late");
    const { token } = await askForLink(alpha.slug, email);
    await owner.authToken.updateMany({ where: { email, tenantId: alpha.id }, data: { expiresAt: new Date(Date.now() - 1) } });
    expect(SIGN_IN_LINK_MINUTES).toBe(15);
    expect((await confirm(alpha.slug, { token, display_name: "Lee Late" })).status).toBe(400);
  });

  it("refuses the link of another company", async () => {
    const email = uniqueEmail("abroad");
    const { token } = await askForLink(alpha.slug, email);
    expect((await confirm(beta.slug, { token, display_name: "Ada Abroad" })).status).toBe(400);
  });

  it("needs the version of the terms", async () => {
    const email = uniqueEmail("terms");
    const { token } = await askForLink(alpha.slug, email);
    const response = await confirmRoute(post(alpha.slug, "/auth/magic-link/confirm", { token, display_name: "Tess Terms" }));
    expect(await response.json()).toMatchObject({ code: "VALIDATION", errors: [{ field: "terms_version" }] });
  });
});

describe("sessions", () => {
  // Done when 2.
  it("answer as not signed in on the host of another company and on the staff endpoint", async () => {
    const cookies = await signIn(alpha.slug, uniqueEmail("home"));
    expect((await portal(alpha.slug, cookies, "{ profile { id } }")).data?.profile.id).toBeTruthy();
    expect((await portal(beta.slug, cookies, "{ profile { id } }")).errors?.[0].extensions?.code).toBe("UNAUTHENTICATED");
    const token = cookies[PORTAL_SESSION_COOKIE];
    for (const cookie of [`${PORTAL_SESSION_COOKIE}=${token}`, `__Host-session=${token}`]) {
      const request = new Request(`http://localhost/t/${alpha.slug}/graphql`, { method: "POST", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify({ query: "{ tenant { id } }" }) });
      expect(((await (await staffGraphQL(request)).json()) as Answer).errors?.[0].extensions?.code).toBe("UNAUTHENTICATED");
    }
  });

  // Done when 7.
  it("end after 30 days without use", async () => {
    const cookies = await signIn(alpha.slug, uniqueEmail("idle"));
    const request = () => new Request(`http://${hostOf(alpha.slug)}/portal/graphql`, { headers: { host: hostOf(alpha.slug), cookie: cookieHeader(cookies) } });
    expect(await authenticatePortal(request(), new Date(Date.now() + (PORTAL_SESSION_IDLE_DAYS - 1) * DAY_MS))).not.toBeNull();
    // The use above moved the time of last use, so the next 30 days count from there.
    expect(await authenticatePortal(request(), new Date(Date.now() + (2 * PORTAL_SESSION_IDLE_DAYS) * DAY_MS))).toBeNull();
  });

  // Done when 7.
  it("end at once when the customer is merged, and the login moves to the target", async () => {
    const email = uniqueEmail("merged");
    const cookies = await signIn(alpha.slug, email, "Mo Merged");
    const sourceId = (await owner.customerAccount.findUniqueOrThrow({ where: { tenantId_email: { tenantId: alpha.id, email } } })).customerId;
    const targetId = await customerWithEmail(alpha.id, "Mo Target", null);
    const merged = await executeCommand(mergeCustomers, await contextOf(alpha.id, founder), { sourceId, targetId }, { idempotencyKey: newId() });
    expect(merged.ok).toBe(true);
    expect((await portal(alpha.slug, cookies, "{ profile { id } }")).errors?.[0].extensions?.code).toBe("UNAUTHENTICATED");
    // The moved login still names its email on the profile (review of #662).
    expect((await owner.customerAccount.findUniqueOrThrow({ where: { tenantId_email: { tenantId: alpha.id, email } } })).customerId).toBe(targetId);
    const again = await signIn(alpha.slug, email);
    expect((await portal(alpha.slug, again, "{ profile { id displayName email } }")).data?.profile).toEqual({ id: targetId, displayName: "Mo Target", email });
  });

  // Decided in #389: a login does not outlive the email it was made with.
  it("end, and the login is disabled, when the office removes the email of the customer", async () => {
    const email = uniqueEmail("removed");
    const cookies = await signIn(alpha.slug, email, "Rae Removed");
    const customerId = (await owner.customerAccount.findUniqueOrThrow({ where: { tenantId_email: { tenantId: alpha.id, email } } })).customerId;
    const saved = await executeCommand(
      saveCustomer,
      await contextOf(alpha.id, founder),
      { id: customerId, input: { kind: "PERSON", displayName: "Rae Removed", contacts: [{ kind: "EMAIL", value: uniqueEmail("right") }] } },
      { idempotencyKey: newId() },
    );
    expect(saved.ok).toBe(true);
    expect((await portal(alpha.slug, cookies, "{ profile { id } }")).errors?.[0].extensions?.code).toBe("UNAUTHENTICATED");
    expect((await askForLink(alpha.slug, email)).sent).toBeNull();
  });

  // #663: a removed email that the office adds back opens the portal again, with a new sign-in.
  it("start again after the office adds the removed email back, and the old session stays ended", async () => {
    const email = uniqueEmail("back");
    const cookies = await signIn(alpha.slug, email, "Bo Back");
    const customerId = (await owner.customerAccount.findUniqueOrThrow({ where: { tenantId_email: { tenantId: alpha.id, email } } })).customerId;
    const save = async (contacts: { kind: string; value: string }[]) =>
      expect(
        (await executeCommand(saveCustomer, await contextOf(alpha.id, founder), { id: customerId, input: { kind: "PERSON", displayName: "Bo Back", contacts } }, { idempotencyKey: newId() })).ok,
      ).toBe(true);
    await save([{ kind: "EMAIL", value: uniqueEmail("wrong") }]);
    expect((await askForLink(alpha.slug, email)).sent).toBeNull();

    await save([{ kind: "EMAIL", value: email }]);
    expect((await portal(alpha.slug, cookies, "{ profile { id } }")).errors?.[0].extensions?.code).toBe("UNAUTHENTICATED");
    const again = await signIn(alpha.slug, email, "Bo Back");
    expect((await portal(alpha.slug, again, "{ profile { id } }")).data?.profile.id).toBe(customerId);
  });

  it("go on when the office saves the customer and keeps the email", async () => {
    const email = uniqueEmail("kept");
    const cookies = await signIn(alpha.slug, email, "Kim Kept");
    const customerId = (await owner.customerAccount.findUniqueOrThrow({ where: { tenantId_email: { tenantId: alpha.id, email } } })).customerId;
    const saved = await executeCommand(
      saveCustomer,
      await contextOf(alpha.id, founder),
      { id: customerId, input: { kind: "PERSON", displayName: "Kim Kept", contacts: [{ kind: "EMAIL", value: email }] } },
      { idempotencyKey: newId() },
    );
    expect(saved.ok).toBe(true);
    expect((await portal(alpha.slug, cookies, "{ profile { id } }")).data?.profile.id).toBe(customerId);
  });

  it("end with sign-out on the host of the company", async () => {
    const cookies = await signIn(alpha.slug, uniqueEmail("out"));
    const response = await signOutRoute(post(alpha.slug, "/auth/sign-out", {}, cookies));
    expect(response.status).toBe(204);
    expect((await portal(alpha.slug, cookies, "{ profile { id } }")).errors?.[0].extensions?.code).toBe("UNAUTHENTICATED");
  });
});

describe("own records", () => {
  let cookies: Cookies;
  let mine: Awaited<ReturnType<typeof recordsOf>>;

  beforeAll(async () => {
    const email = uniqueEmail("mine");
    const customerId = await customerWithEmail(alpha.id, "Max Mine", email);
    mine = await recordsOf(alpha.id, customerId);
    cookies = await signIn(alpha.slug, email);
  });

  it("lists the customer's own orders, quotes and invoices", async () => {
    const answer = await portal(
      alpha.slug,
      cookies,
      "{ orders { nodes { id number status total { amount } balance { amount } lines { description } appointments { id status specialistName canReschedule } cancellation { rule } } } quotes { nodes { id status } totalCount } invoices { nodes { id status balance { amount } canPay } } }",
    );
    expect(answer.errors).toBeUndefined();
    expect(answer.data!.orders.nodes).toEqual([
      expect.objectContaining({ id: mine.order, status: "CONFIRMED", balance: { amount: "10000" }, lines: [{ description: "Drain cleaning" }], appointments: [expect.objectContaining({ id: mine.visit, canReschedule: false })], cancellation: { rule: "ASK" } }),
    ]);
    expect(answer.data!.quotes).toEqual({ nodes: [{ id: mine.quote, status: "SENT" }], totalCount: 1 });
    expect(answer.data!.invoices.nodes).toEqual([{ id: mine.invoice, status: "OPEN", balance: { amount: "10000" }, canPay: false }]);
    expect(JSON.stringify(answer)).not.toContain(otherName);
  });

  it("saves the name, phone and an address", async () => {
    const saved = await portal(alpha.slug, cookies, `mutation { profileSave(displayName: "Max Mine Jr", phone: "(512) 555-0134") { profile { displayName phone } errors { code } } }`);
    expect(saved.data!.profileSave).toEqual({ profile: { displayName: "Max Mine Jr", phone: "(512) 555-0134" }, errors: [] });
    const added = await portal(alpha.slug, cookies, `mutation { addressSave(input: { label: "Office", address: { line1: "2 Side St", city: "Austin", region: "TX", postalCode: "78702", country: "US" } }) { profile { addresses { label } } errors { code } } }`);
    expect(added.data!.addressSave.profile.addresses.map((address: { label: string | null }) => address.label)).toContain("Office");
  });

  // PILOT-I3 (#460): a change of the customer in the portal is the change the office sees, and the other way round.
  it("shows the office the change of the customer, and the customer the change of the office", async () => {
    const email = uniqueEmail("both");
    const customerId = await customerWithEmail(alpha.id, "Bea Both", email);
    const both = await signIn(alpha.slug, email);
    const STAFF_CUSTOMER = "query($id: ID!) { customer(id: $id) { displayName version contacts { kind value } addresses { label } } }";
    const office = async () => (await staff(alpha.slug, founder.cookie, STAFF_CUSTOMER, { id: customerId })).data!.customer;

    expect((await portal(alpha.slug, both, `mutation { profileSave(displayName: "Bea Both-Ways", phone: "(512) 555-0177") { errors { code } } }`)).data!.profileSave.errors).toEqual([]);
    await portal(alpha.slug, both, `mutation { addressSave(input: { label: "Cabin", address: { line1: "9 Lake Rd", city: "Austin", region: "TX", postalCode: "78703", country: "US" } }) { errors { code } } }`);
    const seen = await office();
    expect(seen.displayName).toBe("Bea Both-Ways");
    expect(seen.contacts).toEqual(expect.arrayContaining([{ kind: "EMAIL", value: email }, { kind: "PHONE", value: expect.stringContaining("555") }]));
    expect(seen.addresses.map((address: { label: string | null }) => address.label)).toContain("Cabin");

    const renamed = await staff(
      alpha.slug,
      founder.cookie,
      "mutation($id: ID, $input: CustomerInput!, $version: Int) { customerSave(id: $id, input: $input, version: $version) { errors { code } } }",
      { id: customerId, version: seen.version, input: { kind: "PERSON", displayName: "Beatrice Both", contacts: seen.contacts } },
    );
    expect(renamed.data!.customerSave.errors).toEqual([]);
    expect((await portal(alpha.slug, both, "{ profile { displayName email } }")).data!.profile).toEqual({ displayName: "Beatrice Both", email });
  });

  it("answers UNAUTHENTICATED without a session", async () => {
    expect((await portal(alpha.slug, {}, "{ orders { nodes { id } } }")).errors?.[0].extensions?.code).toBe("UNAUTHENTICATED");
  });

  // Done when 1: every operation of the portal schema, with each id of another customer's records. A new operation is
  // tested without a change here: its arguments are made from the schema.
  it("finds nothing of another customer in any operation", async () => {
    const otherIds = Object.values(others);
    const failures: string[] = [];
    for (const [kind, root] of [["query", portalSchema.getQueryType()!], ["mutation", portalSchema.getMutationType()!]] as const) {
      for (const field of Object.values(root.getFields())) {
        for (const id of hasIdArgument(field) ? otherIds : [null]) {
          const args = field.args.map((arg) => `${arg.name}: ${valueOf(arg.type, id ?? others.order, arg.name === "id" || isIdType(arg.type))}`);
          const query = `${kind} { ${field.name}${args.length ? `(${args.join(", ")})` : ""}${selectionOf(field.type, 0)} }`;
          const answer = await portal(alpha.slug, cookies, query);
          const text = JSON.stringify(answer);
          const leaked = otherIds.filter((other) => other !== id && text.includes(other)).concat(text.includes(otherName) ? [otherName] : []);
          if (leaked.length > 0 || (id !== null && !answersNotFound(answer, field.name))) failures.push(`${query} -> ${text.slice(0, 300)}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The arguments and selections of done when 1, made from the schema.

const isIdType = (type: GraphQLInputType) => getNamedType(type).name === "ID";

function hasIdArgument(field: GraphQLField<unknown, unknown>): boolean {
  const seen = new Set<string>();
  const walk = (type: GraphQLInputType): boolean => {
    const named = getNamedType(type);
    if (named.name === "ID") return true;
    if (!isInputObjectType(named) || seen.has(named.name)) return false;
    seen.add(named.name);
    return Object.values(named.getFields()).some((inner) => walk(inner.type));
  };
  return field.args.some((arg) => walk(arg.type));
}

/**
 * A literal of a type: the other customer's id for every ID, and a valid plain value for every other type, so the
 * answer is about the id. A text is "US", which is also a country code.
 */
function valueOf(type: GraphQLInputType, id: string, asId: boolean): string {
  if (isNonNullType(type)) return valueOf(type.ofType, id, asId);
  if (isListType(type)) return `[${valueOf(type.ofType, id, asId)}]`;
  if (isEnumType(type)) return type.getValues()[0].name;
  if (isInputObjectType(type)) {
    const fields = Object.values(type.getFields()).filter((inner) => isNonNullType(inner.type) || isIdType(inner.type));
    return `{ ${fields.map((inner) => `${inner.name}: ${valueOf(inner.type, id, isIdType(inner.type))}`).join(", ")} }`;
  }
  const plain: Record<string, string> = { ID: JSON.stringify(id), Int: "1", Float: "1", Boolean: "true", Date: '"2027-01-04"', DateTime: '"2027-01-04T15:00:00Z"', Decimal: '"1"', BigInt: '"1"', JSON: "{}", URL: '"https://example.com"', String: asId ? JSON.stringify(id) : '"US"' };
  return plain[type.name] ?? '"US"';
}

/** `__typename`, `id` and the ids one level down, and `errors { code }` of a payload. */
function selectionOf(type: GraphQLOutputType, depth: number): string {
  const named = getNamedType(type);
  if (isScalarType(named) || isEnumType(named)) return "";
  if (!isObjectType(named)) return " { __typename }";
  const fields = named.getFields();
  const parts = ["__typename"];
  if (fields.id) parts.push("id");
  if (fields.errors) parts.push("errors { code }");
  if (depth < 2) {
    for (const inner of Object.values(fields)) {
      if (inner.name === "errors" || inner.args.some((arg) => isNonNullType(arg.type))) continue;
      const innerType = getNamedType(inner.type);
      if (isObjectType(innerType) && (innerType.getFields().id || innerType.getFields().nodes)) parts.push(`${inner.name}${selectionOf(inner.type, depth + 1)}`);
    }
  }
  return ` { ${parts.join(" ")} }`;
}

/** "Not found": a top-level NOT_FOUND, a null answer, a payload with NOT_FOUND, or an operation that is not built yet. */
function answersNotFound(answer: Answer, name: string): boolean {
  const code = answer.errors?.[0]?.extensions?.code;
  if (code === "NOT_FOUND" || code === "NOT_IMPLEMENTED") return true;
  if (answer.errors) return false;
  const value = answer.data?.[name];
  if (value === null) return true;
  return Array.isArray(value?.errors) && value.errors.some((error: { code: string }) => error.code === "NOT_FOUND");
}
