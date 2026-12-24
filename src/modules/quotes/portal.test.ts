import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { IDEMPOTENCY_KEY_HEADER } from "@/platform/commands";
import { createDatabase } from "@/platform/db";
import { fileStore } from "@/platform/files";
import type { FakeFileStore } from "@/platform/files/fake";
import { portalGraphQL } from "@/platform/graphql/endpoints";
import { PORTAL_MAX_DEPTH, PORTAL_MAX_FIELDS, PORTAL_PUBLIC_PER_MINUTE } from "@/platform/graphql/portal/limit";
import { platformUrl } from "@/platform/hosts";
import { newId } from "@/platform/ids";
import { addDays, dateInZone } from "@/platform/time/zones";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { quotePdf } from "./sending";

// PILOT-B4, #417 part 2: the portal endpoint `{slug}.<platform>/graphql` with `company`, `quoteByToken`,
// `quoteAcceptByToken` and `quoteDeclineByToken`, as a customer uses them from the link of a quote. Done when 1, 4, 5.

// The PDF is kept in the file store in memory, so the test needs no S3 service.
process.env.FILES_ADAPTER = "fake";

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ZONE = "America/Chicago";

const SERVICE = "mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } errors { code } } }";
const TAX = `mutation($rate: Decimal!, $validFrom: Date!) { taxRateSave(jurisdiction: "US", taxCategory: "standard", rate: $rate, validFrom: $validFrom) { errors { code } } }`;
const CUSTOMER = "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } errors { code } } }";
const SAVE = "mutation($input: QuoteInput!) { quoteSave(input: $input) { quote { id } errors { code } } }";
const SUBMIT = "mutation($id: ID!) { quoteSubmit(id: $id) { quote { id status publicUrl } errors { code reason } } }";
const REVISE = "mutation($id: ID!) { quoteRevise(id: $id) { quote { id } errors { code } } }";
const WITHDRAW = "mutation($id: ID!) { quoteWithdraw(id: $id) { quote { status } errors { code } } }";

const PORTAL_QUOTE = "id number status validUntil message subtotal { amount currency } tax { amount } total { amount } lines { description quantity unitPrice { amount } total { amount } } pdfUrl acceptedName acceptedAt replacedByToken";
const OPEN = `query($token: String!) { quoteByToken(token: $token) { ${PORTAL_QUOTE} } }`;
const ACCEPT = `mutation($token: String!, $name: String!) { quoteAcceptByToken(token: $token, signedName: $name) { quote { ${PORTAL_QUOTE} } errors { code reason field } } }`;
const DECLINE = `mutation($token: String!, $reason: String) { quoteDeclineByToken(token: $token, reason: $reason) { quote { status } errors { code reason } } }`;
const COMPANY = "{ company { displayName logoUrl primaryColor phone locale timeZone } }";

let founder: TestLogin;
let company: { id: string; slug: string };
let other: { id: string; slug: string };
let locationId: string;
let drain: string;
let customerId: string;

const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);
const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });
const hostOf = (slug: string) => `${slug}.${platformUrl().host}`;
/** Each test has its own address, so the limit of one test does not reach another. */
let addresses = 0;
const nextAddress = () => `198.51.100.${++addresses}`;

type Answer = { data?: Record<string, any> | null; errors?: { message: string; extensions?: { code?: string } }[] }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A request to the portal endpoint of a host, as src/proxy.ts hands it to the route. */
async function portal(query: string, variables: Record<string, unknown> = {}, options: { slug?: string; ip?: string; key?: string } = {}): Promise<Answer> {
  const request = new Request(`http://${hostOf(options.slug ?? company.slug)}/portal/graphql`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": options.ip ?? nextAddress(), [IDEMPOTENCY_KEY_HEADER]: options.key ?? newId() },
    body: JSON.stringify({ query, variables }),
  });
  return (await portalGraphQL(request)).json();
}

/** A sent quote and the token of its link. */
async function sent(lines = [{ catalogItemId: drain, quantity: "2", discount: usd(1_000) }]): Promise<{ id: string; token: string }> {
  const saved = (await run(SAVE, { input: { customerId, locationId, lines, message: "Thank you for asking." } })).data!.quoteSave;
  expect(saved.errors).toEqual([]);
  const submitted = (await run(SUBMIT, { id: saved.quote.id })).data!.quoteSubmit;
  expect(submitted.errors).toEqual([]);
  return { id: saved.quote.id, token: new URL(submitted.quote.publicUrl).pathname.split("/")[2] };
}

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Pat Portal");
  company = await createStaffCompany(owner, founder);
  other = await createStaffCompany(owner, await createLogin(owner, "Oli Other"));
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  await run(TAX, { rate: "0.1", validFrom: dateInZone(new Date(), ZONE) });
  drain = (await run(SERVICE, { input: { kind: "SERVICE", name: "Drain cleaning", unit: "visit", durationMinutes: 60, price: usd(10_000) } })).data!.catalogItemSave.catalogItem.id;
  customerId = (await run(CUSTOMER, { input: { kind: "PERSON", displayName: "Maria Perez" } })).data!.customerSave.customer.id;
});

describe("company", () => {
  it("is the company of the host, with its legal name until a look is saved", async () => {
    const { legalName, locale, timeZone } = await owner.tenant.findUniqueOrThrow({ where: { id: company.id } });
    const answer = await portal(COMPANY);
    expect(answer.errors).toBeUndefined();
    expect(answer.data!.company).toEqual({ displayName: legalName, logoUrl: null, primaryColor: null, phone: null, locale, timeZone });
  });

  it("answers NOT_FOUND on the host of an unknown company", async () => {
    const answer = await portal(COMPANY, {}, { slug: "no-such-company-here" });
    expect(answer.errors?.[0]?.extensions?.code).toBe("NOT_FOUND");
  });
});

describe("quoteByToken", () => {
  it("opens the sent quote without signing in, and stores only the first opening as viewed", async () => {
    const quote = await sent();
    const answer = await portal(OPEN, { token: quote.token });
    expect(answer.errors).toBeUndefined();
    expect(answer.data!.quoteByToken).toMatchObject({
      id: quote.id,
      status: "SENT",
      message: "Thank you for asking.",
      // Two visits at 100.00 less 10.00 of discount, and 10 % tax.
      lines: [{ description: "Drain cleaning", quantity: "2", unitPrice: { amount: "10000" }, total: { amount: "19000" } }],
      subtotal: { amount: "19000", currency: "USD" },
      tax: { amount: "1900" },
      total: { amount: "20900" },
      acceptedName: null,
      replacedByToken: null,
    });
    const first = (await owner.quote.findUniqueOrThrow({ where: { id: quote.id } })).viewedAt;
    expect(first).not.toBeNull();
    await portal(OPEN, { token: quote.token });
    expect((await owner.quote.findUniqueOrThrow({ where: { id: quote.id } })).viewedAt).toEqual(first);
    const viewed = await owner.stateTransition.count({ where: { entityId: quote.id, event: "viewed" } });
    expect(viewed).toBe(1);
  });

  it("gives the PDF that sending made as a download, and no link before it is made (PILOT-F4.5)", async () => {
    const quote = await sent();
    expect((await portal(OPEN, { token: quote.token })).data!.quoteByToken.pdfUrl).toBeNull();
    const made = await quotePdf(company.id, quote.id, new Date());
    const url = (await portal(OPEN, { token: quote.token })).data!.quoteByToken.pdfUrl as string;
    expect(url).toMatch(/^https?:\/\//);
    const download = await (fileStore() as FakeFileStore).fetch(url);
    expect(download.status).toBe(200);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(new Uint8Array(made.content));
  });

  it("opens nothing for a wrong token, or for the token of another company's host", async () => {
    const quote = await sent();
    expect((await portal(OPEN, { token: `${quote.token}x` })).data!.quoteByToken).toBeNull();
    expect((await portal(OPEN, { token: quote.token }, { slug: other.slug })).data!.quoteByToken).toBeNull();
    expect((await owner.quote.findUniqueOrThrow({ where: { id: quote.id } })).viewedAt).toBeNull();
  });
});

describe("quoteAcceptByToken", () => {
  it("stores the signed name, time and address, and makes one requested order even when sent twice", async () => {
    const quote = await sent();
    const empty = (await portal(ACCEPT, { token: quote.token, name: "  " })).data!.quoteAcceptByToken;
    expect(empty.errors).toEqual([{ code: "VALIDATION", reason: "required", field: ["signedName"] }]);
    const twoLines = (await portal(ACCEPT, { token: quote.token, name: "Maria\nPerez" })).data!.quoteAcceptByToken;
    expect(twoLines.errors).toEqual([{ code: "VALIDATION", reason: "control_characters", field: ["signedName"] }]);
    // C1 controls, bidi overrides, zero-width characters and line separators change how the printed name reads (#567).
    for (const name of ["Maria\u0085Perez", "Maria \u202eezereP", "Maria\u200bPerez", "Maria\u2028Perez"]) {
      const refused = (await portal(ACCEPT, { token: quote.token, name })).data!.quoteAcceptByToken;
      expect(refused.errors, JSON.stringify(name)).toEqual([{ code: "VALIDATION", reason: "control_characters", field: ["signedName"] }]);
    }
    for (const name of ["-", "...", "\u0301\u0301"]) {
      const refused = (await portal(ACCEPT, { token: quote.token, name })).data!.quoteAcceptByToken;
      expect(refused.errors, JSON.stringify(name)).toEqual([{ code: "VALIDATION", reason: "no_letters", field: ["signedName"] }]);
    }

    const ip = nextAddress();
    const accepted = (await portal(ACCEPT, { token: quote.token, name: " María Pérez-O'Neil " }, { ip })).data!.quoteAcceptByToken;
    expect(accepted.errors).toEqual([]);
    expect(accepted.quote).toMatchObject({ status: "ACCEPTED", acceptedName: "María Pérez-O'Neil", acceptedAt: expect.any(String) });
    const stored = await owner.quote.findUniqueOrThrow({ where: { id: quote.id } });
    expect(stored).toMatchObject({ acceptedName: "María Pérez-O'Neil", acceptedIp: ip, acceptedNote: null });
    const again = (await portal(ACCEPT, { token: quote.token, name: "Maria Perez" })).data!.quoteAcceptByToken;
    expect(again.errors).toEqual([]);
    const orders = await owner.salesOrder.findMany({ where: { quoteId: quote.id } });
    expect(orders.map((order) => order.status)).toEqual(["requested"]);
    // The history names no person for a customer without a session.
    const history = await owner.stateTransition.findFirstOrThrow({ where: { entityId: quote.id, event: "accepted" } });
    expect(history).toMatchObject({ actorType: "customer", actorId: null });
  });

  it("refuses a quote that has ended, even from a page opened before its end", async () => {
    const quote = await sent();
    // The last day was yesterday: the link has ended as well, and the answer still names the reason.
    const yesterday = addDays(dateInZone(new Date(), ZONE), -1);
    await owner.quote.update({ where: { id: quote.id }, data: { validUntil: new Date(`${yesterday}T00:00:00Z`) } });
    const answer = (await portal(ACCEPT, { token: quote.token, name: "Maria Perez" })).data!.quoteAcceptByToken;
    expect(answer.errors).toEqual([{ code: "GUARD_FAILED", reason: "quote_expired", field: null }]);
    // An ended link learns only the reason, not the quote (review of #564).
    expect(answer.quote).toBeNull();
    expect((await portal(OPEN, { token: quote.token })).data!.quoteByToken).toBeNull();
    expect(await owner.salesOrder.count({ where: { quoteId: quote.id } })).toBe(0);
  });

  it("refuses a replaced quote, whose link leads to the newest revision once that one is sent", async () => {
    const quote = await sent();
    const next = (await run(REVISE, { id: quote.id })).data!.quoteRevise.quote.id as string;
    const replaced = (await portal(ACCEPT, { token: quote.token, name: "Maria Perez" })).data!.quoteAcceptByToken;
    expect(replaced.errors).toEqual([{ code: "GUARD_FAILED", reason: "quote_replaced", field: null }]);
    expect(replaced.quote).toBeNull();
    expect((await portal(OPEN, { token: quote.token })).data!.quoteByToken).toMatchObject({ status: "SUPERSEDED", replacedByToken: null });

    expect((await run(SUBMIT, { id: next })).data!.quoteSubmit.errors).toEqual([]);
    // Only quoteByToken leads on; a refused answer gives no token of the new revision (review of #564).
    const declined = (await portal(DECLINE, { token: quote.token })).data!.quoteDeclineByToken;
    expect(declined).toEqual({ quote: null, errors: [{ code: "GUARD_FAILED", reason: "quote_replaced" }] });
    const token = (await portal(OPEN, { token: quote.token })).data!.quoteByToken.replacedByToken as string;
    expect((await portal(OPEN, { token })).data!.quoteByToken).toMatchObject({ id: next, status: "SENT" });
  });
});

describe("the link of a replaced quote (#567)", () => {
  /** Revises a sent quote and sends the revision. */
  async function revisedAndSent(id: string): Promise<string> {
    const next = (await run(REVISE, { id })).data!.quoteRevise.quote.id as string;
    expect((await run(SUBMIT, { id: next })).data!.quoteSubmit.errors).toEqual([]);
    return next;
  }
  const leadsTo = async (token: string) => (await portal(OPEN, { token })).data!.quoteByToken.replacedByToken as string | null;

  it("leads past every revision to the newest one that was sent, also once it is accepted", async () => {
    const quote = await sent();
    const second = await revisedAndSent(quote.id);
    const third = await revisedAndSent(second);
    // Once a draft replaces the newest sent revision, the old link leads nowhere until the draft is sent.
    await run(REVISE, { id: third });
    expect((await owner.quote.findUniqueOrThrow({ where: { id: third } })).status).toBe("superseded");
    expect(await leadsTo(quote.token)).toBeNull();
    const fourth = (await owner.quote.findFirstOrThrow({ where: { supersedesId: third } })).id;
    expect((await run(SUBMIT, { id: fourth })).data!.quoteSubmit.errors).toEqual([]);
    const token = (await leadsTo(quote.token))!;
    expect((await portal(OPEN, { token })).data!.quoteByToken).toMatchObject({ id: fourth, status: "SENT" });
    expect((await portal(ACCEPT, { token, name: "Maria Perez" })).data!.quoteAcceptByToken.errors).toEqual([]);
    expect(await leadsTo(quote.token)).toBe(token);
  });

  it("leads nowhere once the newest sent revision is withdrawn or declined", async () => {
    const quote = await sent();
    const next = await revisedAndSent(quote.id);
    expect((await run(WITHDRAW, { id: next })).data!.quoteWithdraw).toEqual({ quote: { status: "WITHDRAWN" }, errors: [] });
    expect(await leadsTo(quote.token)).toBeNull();

    const other = await sent();
    const declined = await revisedAndSent(other.id);
    const token = (await leadsTo(other.token))!;
    expect((await portal(DECLINE, { token })).data!.quoteDeclineByToken.errors).toEqual([]);
    expect((await owner.quote.findUniqueOrThrow({ where: { id: declined } })).status).toBe("declined");
    expect(await leadsTo(other.token)).toBeNull();
  });
});

describe("quoteDeclineByToken", () => {
  it("declines with the reason, and a declined quote cannot be accepted", async () => {
    const quote = await sent();
    const declined = (await portal(DECLINE, { token: quote.token, reason: "  Too expensive for now.  " })).data!.quoteDeclineByToken;
    expect(declined).toEqual({ quote: { status: "DECLINED" }, errors: [] });
    expect((await owner.quote.findUniqueOrThrow({ where: { id: quote.id } })).declineReason).toBe("Too expensive for now.");
    const accept = (await portal(ACCEPT, { token: quote.token, name: "Maria Perez" })).data!.quoteAcceptByToken;
    expect(accept.errors[0].code).toBe("INVALID_TRANSITION");
  });

  it("refuses to decline after the link has ended, while the quote still waits to expire, and shows no quote", async () => {
    const quote = await sent();
    const yesterday = addDays(dateInZone(new Date(), ZONE), -1);
    await owner.quote.update({ where: { id: quote.id }, data: { validUntil: new Date(`${yesterday}T00:00:00Z`) } });
    const answer = (await portal(DECLINE, { token: quote.token, reason: "Old email" })).data!.quoteDeclineByToken;
    expect(answer).toEqual({ quote: null, errors: [{ code: "GUARD_FAILED", reason: "quote_expired" }] });
    expect((await owner.quote.findUniqueOrThrow({ where: { id: quote.id } })).status).toBe("sent");
  });
});

describe("the endpoint", () => {
  /**
   * Runs requests at one frozen instant. The limit counts in fixed minutes: requests that cross into the next minute
   * start a new count, so the request above the limit would pass. With the whole suite beside it, the 61 requests take
   * seconds, and they crossed a minute now and then.
   */
  async function inOneMinute(requests: () => Promise<void>) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date());
    try {
      await requests();
    } finally {
      vi.useRealTimers();
    }
  }

  it("answers operations for signed-in customers with UNAUTHENTICATED", async () => {
    const answer = await portal("{ quotes { totalCount } }");
    expect(answer.errors?.[0]?.extensions?.code).toBe("UNAUTHENTICATED");
  });

  it(`takes ${PORTAL_PUBLIC_PER_MINUTE} public operations per address in a minute`, async () => {
    const ip = nextAddress();
    await inOneMinute(async () => {
      for (let request = 0; request < PORTAL_PUBLIC_PER_MINUTE; request++) {
        expect((await portal(OPEN, { token: "wrong.token" }, { ip })).errors).toBeUndefined();
      }
      expect((await portal(OPEN, { token: "wrong.token" }, { ip })).errors?.[0]?.extensions?.code).toBe("RATE_LIMITED");
      expect((await portal(OPEN, { token: "wrong.token" })).errors).toBeUndefined();
    });
  });

  it("counts the addresses of one IPv6 /64 together (#567)", async () => {
    const network = `2001:db8:${++addresses}:567`;
    const aliases = (count: number) => `{ ${Array.from({ length: count }, (_, at) => `q${at}: quoteByToken(token: "wrong.token") { id }`).join(" ")} }`;
    expect((await portal(aliases(PORTAL_PUBLIC_PER_MINUTE), {}, { ip: `${network}::1` })).errors).toBeUndefined();
    expect((await portal(OPEN, { token: "wrong.token" }, { ip: `${network}:a:b:c:d` })).errors?.[0]?.extensions?.code).toBe("RATE_LIMITED");
    expect((await portal(OPEN, { token: "wrong.token" }, { ip: `2001:db8:${++addresses}:567::1` })).errors).toBeUndefined();
  });

  it("counts every root field of a request, aliases too (review of #564)", async () => {
    const ip = nextAddress();
    const aliases = (count: number) => `{ ${Array.from({ length: count }, (_, at) => `q${at}: quoteByToken(token: "wrong.token") { id }`).join(" ")} }`;
    expect((await portal(aliases(PORTAL_PUBLIC_PER_MINUTE + 1), {}, { ip })).errors?.[0]?.extensions?.code).toBe("RATE_LIMITED");
    const other = nextAddress();
    await inOneMinute(async () => {
      expect((await portal(aliases(PORTAL_PUBLIC_PER_MINUTE - 1), {}, { ip: other })).errors).toBeUndefined();
      expect((await portal(aliases(2), {}, { ip: other })).errors?.[0]?.extensions?.code).toBe("RATE_LIMITED");
    });
  });

  it(`refuses a request deeper than ${PORTAL_MAX_DEPTH} or with more than ${PORTAL_MAX_FIELDS} fields`, async () => {
    const many = `{ quoteByToken(token: "wrong.token") { ${Array.from({ length: PORTAL_MAX_FIELDS }, (_, at) => `f${at}: id`).join(" ")} } }`;
    expect((await portal(many)).errors?.[0]?.extensions?.code).toBe("VALIDATION");
    // Fragments count where they are spread.
    const nested = (depth: number): string => (depth === 0 ? "name" : `ofType { ${nested(depth - 1)} }`);
    const deep = `{ __type(name: "Quote") { ...T } } fragment T on __Type { fields { type { ${nested(PORTAL_MAX_DEPTH)} } } }`;
    expect((await portal(deep)).errors?.[0]?.extensions?.code).toBe("VALIDATION");
    expect((await portal(OPEN, { token: "wrong.token" })).errors).toBeUndefined();
  });
});
