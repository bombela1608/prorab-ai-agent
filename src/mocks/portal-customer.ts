import type { GraphQLFieldResolver } from "graphql";
import { addressSchema } from "@/modules/company/location-input";
import { CRM_NAME_MAX, CRM_TEXT_MAX, normalPhone } from "@/modules/crm/rules";
import type { RequestContext } from "@/platform/context";
import type { GraphQLContext } from "@/platform/graphql/context";
import { AppError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import type { MockTenant } from "./fixtures";
import type { Store } from "./store";

// The mock of the sign-in of a customer and of their own records in the portal (PILOT-F6 on the contract of PILOT-B7
// part 1, #662): `POST /auth/magic-link`, `/auth/magic-link/confirm`, `/auth/sign-out` on the host of a company, and
// `profile`, `profileSave`, `addressSave`, `orders`, `order`, `quotes`, `invoices`.
//
// Every address gets the email at once. The code is always MOCK_SIGN_IN_CODE, and the link of the email is
// `/sign-in#<mockSignInToken(email)>`. An address whose name starts with "new" (new-maria@example.com) belongs to a new
// customer: signing in needs a name, and the customer has no records yet. Any other address is Maria Perez, a known
// customer with example orders, quotes, invoices and an address; each address has its own copy, so tests do not meet.
// Until B6, B5 and B3: the cancellation of an open order is ASK, nothing can be moved, and nothing can be paid.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

/** The code of every sign-in email of the mock. */
export const MOCK_SIGN_IN_CODE = "123456";
/** The cookie of a customer's session in the mock: no __Host- prefix, so it works on http://alpha.localhost too. */
export const MOCK_PORTAL_SESSION_COOKIE = "mock_portal_session";
/** An address that starts with this is a new customer in the mock. */
export const MOCK_NEW_CUSTOMER_PREFIX = "new";
/** Wrong codes before the code is refused, as SIGN_IN_CODE_ATTEMPTS of the server. */
const CODE_ATTEMPTS = 5;
/** Longest name of a new customer and longest version of the terms, as the server takes them. */
const DISPLAY_NAME_MAX = 200;
const TERMS_VERSION_MAX = 50;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** The token of the link in the sign-in email of an address: its base64url, behind a fixed word. */
export function mockSignInToken(email: string): string {
  return `mock-link-${Buffer.from(email.trim().toLowerCase()).toString("base64url")}`;
}

const usd = (cents: number) => ({ amount: String(cents), currency: "USD" });
const line = (description: string, quantity: number, cents: number) => ({ description, quantity: String(quantity), unitPrice: usd(cents), total: usd(quantity * cents) });

interface MockVisit {
  id: string;
  status: string;
  startsAt: string;
  endsAt: string;
  serviceNames: string[];
  specialistName: string | null;
}

interface MockOrder {
  id: string;
  number: string;
  status: string;
  createdAt: string;
  lines: ReturnType<typeof line>[];
  paid: number;
  visits: MockVisit[];
}

interface MockQuote {
  id: string;
  number: string;
  status: string;
  createdAt: string;
  validUntil: string;
  message: string | null;
  lines: ReturnType<typeof line>[];
  acceptedName: string | null;
  acceptedAt: string | null;
}

interface MockInvoice {
  id: string;
  number: string;
  status: string;
  createdAt: string;
  dueAt: string | null;
  lines: ReturnType<typeof line>[];
  paid: number;
}

interface MockAddress {
  id: string;
  label: string | null;
  address: { line1: string; line2: string | null; city: string; region: string; postalCode: string; country: string };
  accessNotes: string | null;
}

interface MockAccount {
  id: string;
  email: string;
  createdAt: string;
  displayName: string;
  phone: string | null;
  locale: string | null;
  version: number;
  addresses: MockAddress[];
  orders: MockOrder[];
  quotes: MockQuote[];
  invoices: MockInvoice[];
}

interface MockSignIn {
  attempts: number;
  used: boolean;
}

const sum = (lines: { total: { amount: string } }[]) => lines.reduce((total, row) => total + Number(row.total.amount), 0);
const iso = (time: number) => new Date(time).toISOString();
const day = (time: number) => iso(time).slice(0, 10);
/** A time at a whole hour of UTC, `days` from now. */
const atHour = (now: number, days: number, hour: number) => {
  const date = new Date(now + days * DAY_MS);
  date.setUTCHours(hour, 0, 0, 0);
  return date.getTime();
};

/** The records of Maria Perez, the known customer, as of `now`. */
function knownRecords(now: number): Pick<MockAccount, "displayName" | "phone" | "addresses" | "orders" | "quotes" | "invoices"> {
  const visit = (start: number, minutes: number, status: string, services: string[], specialist: string | null): MockVisit => ({
    id: newId(),
    status,
    startsAt: iso(start),
    endsAt: iso(start + minutes * 60_000),
    serviceNames: services,
    specialistName: specialist,
  });
  const drain = [line("Drain cleaning", 1, 18_000)];
  const ac = [line("AC service", 1, 15_000), line("Filter", 2, 1_500)];
  const camera = [line("Camera check", 1, 9_500)];
  return {
    displayName: "Maria Perez",
    phone: "+14155550100",
    addresses: [{ id: newId(), label: "Home", address: { line1: "12 Pine St", line2: "Apt 4", city: "Seattle", region: "WA", postalCode: "98101", country: "US" }, accessNotes: "Gate code 4512." }],
    orders: [
      { id: newId(), number: "SO-512", status: "CONFIRMED", createdAt: iso(now - 3 * DAY_MS), lines: drain, paid: 0, visits: [visit(atHour(now, 1, 17), 90, "SCHEDULED", ["Drain cleaning"], "Dina")] },
      { id: newId(), number: "SO-431", status: "COMPLETED", createdAt: iso(now - 50 * DAY_MS), lines: ac, paid: sum(ac), visits: [visit(atHour(now, -48, 16), 60, "COMPLETED", ["AC service"], "Dina")] },
      { id: newId(), number: "SO-398", status: "CANCELLED", createdAt: iso(now - 75 * DAY_MS), lines: camera, paid: 0, visits: [visit(atHour(now, -70, 18), 45, "CANCELLED", ["Camera check"], null)] },
    ],
    quotes: [
      { id: newId(), number: "Q-208", status: "SENT", createdAt: iso(now - 2 * DAY_MS), validUntil: day(now + 14 * DAY_MS), message: "The price includes parts and labor.", lines: [line("Water heater, 50 gal", 1, 120_000), line("Installation", 1, 45_000)], acceptedName: null, acceptedAt: null },
      { id: newId(), number: "Q-190", status: "ACCEPTED", createdAt: iso(now - 52 * DAY_MS), validUntil: day(now - 30 * DAY_MS), message: null, lines: ac, acceptedName: "Maria Perez", acceptedAt: iso(now - 51 * DAY_MS) },
    ],
    invoices: [
      { id: newId(), number: "INV-104", status: "OPEN", createdAt: iso(now - 10 * DAY_MS), dueAt: iso(now - 2 * DAY_MS), lines: [line("Service call", 1, 12_000)], paid: 0 },
      { id: newId(), number: "INV-097", status: "PAID", createdAt: iso(now - 48 * DAY_MS), dueAt: iso(now - 34 * DAY_MS), lines: ac, paid: sum(ac) },
    ],
  };
}

export interface PortalCustomerDeps {
  storeOf: (tenantId: string) => Store;
  tenantOfHost: (request: Request) => MockTenant | null;
}

/** A refusal of the REST sign-in paths, in the shape of src/modules/portal/http.ts. */
export interface MockAuthAnswer {
  status: number;
  body?: unknown;
  session?: string;
  endSession?: boolean;
}

const problem = (status: number, code: string, title: string, reason?: string, field?: string): MockAuthAnswer => ({
  status,
  body: { type: "about:blank", title, status, code, ...(reason ? { reason } : {}), ...(field ? { errors: [{ field, code }] } : {}) },
});

const wrongCode = problem(400, "VALIDATION", "The link or code does not work. Ask for a new one.", "code_invalid");

const error = (code: string, reason: string | null, message: string, field: string[] | null = null) => ({ __typename: "UserError", code, reason, message, field, details: null });

export function portalCustomerMock({ storeOf, tenantOfHost }: PortalCustomerDeps) {
  const accountsOf = (store: Store) => store.singleton("portal:accounts", () => new Map<string, MockAccount>()) as Map<string, MockAccount>;
  const signInsOf = (store: Store) => store.singleton("portal:sign-ins", () => new Map<string, MockSignIn>()) as Map<string, MockSignIn>;
  const sessionsOf = (store: Store) => store.singleton("portal:sessions", () => new Map<string, string>()) as Map<string, string>;

  function emailOfToken(token: string): string | null {
    if (!token.startsWith("mock-link-")) return null;
    const email = Buffer.from(token.slice("mock-link-".length), "base64url").toString("utf8");
    return EMAIL.test(email) ? email : null;
  }

  /** The customer of a session cookie on the host of its company, as a request context, or null. */
  function sessionOf(request: Request, cookie: string | null): RequestContext | null {
    const tenant = tenantOfHost(request);
    if (!tenant || !cookie) return null;
    const store = storeOf(tenant.id);
    const email = sessionsOf(store).get(cookie);
    const account = email ? accountsOf(store).get(email) : undefined;
    if (!account) return null;
    return { tenantId: tenant.id, actor: { type: "customer", id: account.id }, requestId: "", now: new Date(), sessionId: cookie, can: (permission) => permission === "customer" || permission === "public" };
  }

  /** `POST /auth/magic-link`: always 202 for a valid address; the email "arrives" at once. */
  function requestSignIn(request: Request, body: Record<string, unknown>): MockAuthAnswer {
    const tenant = tenantOfHost(request);
    if (!tenant) return { status: 404 };
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!EMAIL.test(email)) return problem(400, "VALIDATION", "Write a valid email.", "invalid", "email");
    signInsOf(storeOf(tenant.id)).set(email, { attempts: 0, used: false });
    return { status: 202, body: { received: true } };
  }

  /** `POST /auth/magic-link/confirm` with `token`, or with `email` and `code`; a new customer also sends `display_name`. */
  function confirmSignIn(request: Request, body: Record<string, unknown>): MockAuthAnswer {
    const tenant = tenantOfHost(request);
    if (!tenant) return { status: 404 };
    const terms = typeof body.terms_version === "string" ? body.terms_version.trim() : "";
    if (!terms || terms.length > TERMS_VERSION_MAX) return problem(400, "VALIDATION", "Accept the terms to sign in.", terms ? "too_long" : "required", "terms_version");
    const store = storeOf(tenant.id);
    const byLink = typeof body.token === "string" && body.token !== "";
    const email = byLink ? emailOfToken(String(body.token)) : typeof body.email === "string" ? body.email.trim().toLowerCase() : null;
    const pending = email ? signInsOf(store).get(email) : undefined;
    if (!email || !pending || pending.used || pending.attempts >= CODE_ATTEMPTS) return wrongCode;
    if (!byLink && body.code !== MOCK_SIGN_IN_CODE) {
      pending.attempts += 1;
      return wrongCode;
    }
    const accounts = accountsOf(store);
    const name = typeof body.display_name === "string" ? body.display_name.trim() : "";
    const isNew = email.startsWith(MOCK_NEW_CUSTOMER_PREFIX) && !accounts.has(email);
    if (isNew && !name) return problem(400, "VALIDATION", "Write your name.", "required", "display_name");
    if (isNew && name.length > DISPLAY_NAME_MAX) return problem(400, "VALIDATION", `The name has more than ${DISPLAY_NAME_MAX} characters.`, "too_long", "display_name");
    pending.used = true;
    if (!accounts.has(email)) {
      const now = Date.now();
      const records = isNew ? { displayName: name, phone: null, addresses: [], orders: [], quotes: [], invoices: [] } : knownRecords(now);
      accounts.set(email, { id: newId(), email, createdAt: iso(now), locale: "en-US", version: 1, ...records });
    }
    const session = newId();
    sessionsOf(store).set(session, email);
    return { status: 200, body: { status: "signed_in" }, session };
  }

  /** `POST /auth/sign-out` on the host of a company: ends the session of the cookie. */
  function signOut(request: Request, cookie: string | null): MockAuthAnswer {
    const tenant = tenantOfHost(request);
    if (tenant && cookie) sessionsOf(storeOf(tenant.id)).delete(cookie);
    return { status: 204, endSession: true };
  }

  /** The account of the signed-in customer of the request; UNAUTHENTICATED without one, as the server's @auth. */
  function accountOf(context: GraphQLContext): MockAccount {
    const tenant = tenantOfHost(context.request);
    const session = context.session;
    if (!tenant || session?.actor.type !== "customer" || session.tenantId !== tenant.id) throw new AppError("UNAUTHENTICATED", "Sign in to see this.");
    const account = [...accountsOf(storeOf(tenant.id)).values()].find((row) => row.id === session.actor.id);
    if (!account) throw new AppError("UNAUTHENTICATED", "Sign in to see this.");
    return account;
  }

  const stamps = (createdAt: string) => ({ createdAt, updatedAt: createdAt, version: 1 });
  const askCancellation = { rule: "ASK", fee: null, freeUntil: null, requestedAt: null };
  const closedCancellation = { rule: "CLOSED", fee: null, freeUntil: null, requestedAt: null };
  const isOpen = (status: string) => status === "REQUESTED" || status === "CONFIRMED";

  const profileOf = (account: MockAccount) => ({
    __typename: "Profile",
    id: account.id,
    ...stamps(account.createdAt),
    version: account.version,
    displayName: account.displayName,
    email: account.email,
    phone: account.phone,
    locale: account.locale,
    addresses: account.addresses,
  });

  const orderOf = (row: MockOrder) => {
    const total = sum(row.lines);
    const cancellation = isOpen(row.status) ? askCancellation : closedCancellation;
    return {
      __typename: "Order",
      id: row.id,
      ...stamps(row.createdAt),
      number: row.number,
      status: row.status,
      lines: row.lines,
      total: usd(total),
      balance: usd(total - row.paid),
      cancellation,
      appointments: row.visits.map((visit) => ({ __typename: "Visit", ...visit, orderNumber: row.number, canReschedule: false, cancellation, specialistPhotoUrl: null })),
    };
  };

  const quoteOf = (row: MockQuote) => {
    const total = sum(row.lines);
    const tax = Math.round(total / 10);
    return {
      __typename: "Quote",
      ...stamps(row.createdAt),
      id: row.id,
      number: row.number,
      status: row.status,
      lines: row.lines,
      subtotal: usd(total),
      tax: usd(tax),
      total: usd(total + tax),
      validUntil: row.validUntil,
      message: row.message,
      pdfUrl: null,
      acceptedName: row.acceptedName,
      acceptedAt: row.acceptedAt,
      replacedByToken: null,
    };
  };

  const invoiceOf = (row: MockInvoice) => {
    const total = sum(row.lines);
    const balance = total - row.paid;
    const unpaid = row.status === "OPEN" || row.status === "PARTIALLY_PAID";
    return {
      __typename: "Invoice",
      ...stamps(row.createdAt),
      id: row.id,
      number: row.number,
      status: row.status,
      isOverdue: unpaid && row.dueAt !== null && Date.parse(row.dueAt) < Date.now(),
      lines: row.lines,
      total: usd(total),
      balance: usd(balance),
      dueAt: row.dueAt,
      pdfUrl: null,
      canPay: false,
      lastPayment: null,
    };
  };

  /** A page of a list, newest first, with an `after` cursor that is the index of the next row. */
  function page<Row extends { createdAt: string }, Shown>(rows: Row[], args: Args, show: (row: Row) => Shown) {
    const sorted = [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const first = typeof args.first === "number" ? Math.max(0, Math.min(args.first, 100)) : 50;
    const start = typeof args.after === "string" ? Number(args.after) || 0 : 0;
    const nodes = sorted.slice(start, start + first);
    const end = start + nodes.length;
    return { nodes: nodes.map(show), pageInfo: { hasNextPage: end < sorted.length, endCursor: nodes.length ? String(end) : null }, totalCount: sorted.length };
  }

  const resolvers: { Query: Record<string, Resolver>; Mutation: Record<string, Resolver> } = {
    Query: {
      profile: (_parent, _args, context) => profileOf(accountOf(context)),
      orders: (_parent, args, context) => page(accountOf(context).orders, args, orderOf),
      order: (_parent, args, context) => {
        const row = accountOf(context).orders.find((order) => order.id === args.id);
        return row ? orderOf(row) : null;
      },
      quotes: (_parent, args, context) => page(accountOf(context).quotes, args, quoteOf),
      invoices: (_parent, args, context) => {
        const unpaid = (row: MockInvoice) => row.status === "OPEN" || row.status === "PARTIALLY_PAID";
        const rows = accountOf(context).invoices.filter((row) => !args.unpaidOnly || unpaid(row));
        return page(rows, args, invoiceOf);
      },
    },
    Mutation: {
      profileSave: (_parent, args, context) => {
        const account = accountOf(context);
        const displayName = String(args.displayName ?? "").trim();
        const errors = [];
        if (!displayName) errors.push(error("VALIDATION", "required", "Write your name.", ["displayName"]));
        else if (displayName.length > CRM_NAME_MAX) errors.push(error("VALIDATION", "too_long", "The name is too long.", ["displayName"]));
        const phoneText = typeof args.phone === "string" ? args.phone.trim() : "";
        const phone = phoneText ? normalPhone(phoneText, "US") : null;
        if (phoneText && !phone) errors.push(error("VALIDATION", "invalid", "Write a valid phone number.", ["phone"]));
        if (args.locale && args.locale !== "en-US") errors.push(error("VALIDATION", "invalid", "Choose a language from the list.", ["locale"]));
        if (errors.length > 0) return { profile: null, errors };
        // An empty phone keeps the stored one, as on the server.
        Object.assign(account, { displayName, ...(phone ? { phone } : {}), ...(args.locale ? { locale: args.locale } : {}), version: account.version + 1 });
        return { profile: profileOf(account), errors: [] };
      },
      addressSave: (_parent, args, context) => {
        const account = accountOf(context);
        const input = (args.input ?? {}) as Record<string, unknown>;
        const label = typeof input.label === "string" ? input.label.trim() || null : null;
        const accessNotes = typeof input.accessNotes === "string" ? input.accessNotes.trim() || null : null;
        if (label && label.length > CRM_NAME_MAX) return { profile: null, errors: [error("VALIDATION", "too_long", "The label is too long.", ["input", "label"])] };
        if (accessNotes && accessNotes.length > CRM_TEXT_MAX) return { profile: null, errors: [error("VALIDATION", "too_long", "The notes are too long.", ["input", "accessNotes"])] };
        const parsed = addressSchema.safeParse(input.address);
        if (!parsed.success) {
          const field = String(parsed.error.issues[0]?.path[0] ?? "line1");
          return { profile: null, errors: [error("VALIDATION", "invalid", "Fill in the address.", ["input", "address", field])] };
        }
        const address = { ...parsed.data, line2: parsed.data.line2 || null };
        if (typeof input.id === "string" && input.id) {
          const own = account.addresses.find((row) => row.id === input.id);
          if (!own) return { profile: null, errors: [error("NOT_FOUND", null, "Not found.", ["input", "id"])] };
          Object.assign(own, { label, address, accessNotes });
        } else {
          account.addresses.push({ id: newId(), label, address, accessNotes });
        }
        account.version += 1;
        return { profile: profileOf(account), errors: [] };
      },
    },
  };

  return { sessionOf, requestSignIn, confirmSignIn, signOut, resolvers };
}
