import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { createDatabase } from "@/platform/db";
import { eventBus, type DomainEvent, type EventBus, type EventHandler } from "@/platform/events";
import { newId } from "@/platform/ids";
import { liveUpdates } from "@/platform/live";
import { windowStart } from "@/platform/rate-limit";
import { withTenant } from "@/platform/tenancy";
import { createLogin, createStaffCompany, staff, type Answer, type TestLogin } from "../../../test/staff";
import { registerConversationHandlers } from "./live";
import { solvedProofEnds, solveProof, VISITOR_SESSION_DAYS } from "./tokens";
import {
  askForPerson,
  CHAT_SPIKE_EVENT,
  frameAncestors,
  listWidgetMessages,
  MESSAGES_PER_VISITOR_MINUTE,
  PROOF_ABOVE_COMPANY_HOUR,
  PROOF_ABOVE_IP_HOUR,
  publicWidget,
  saveWidgetContact,
  sendWidgetMessage,
  SESSIONS_PER_COMPANY_HOUR,
  SESSIONS_PER_IP_HOUR,
  startWidgetSession,
  streamWidget,
  VISITOR_MESSAGES_PER_COMPANY_HOUR,
} from "./widget";

// The scope of a company as it is, only watched: the test of the stream counts the queries of an open chat.
vi.mock("@/platform/tenancy", async (original) => {
  const tenancy = await original<typeof import("@/platform/tenancy")>();
  return { ...tenancy, withTenant: vi.fn(tenancy.withTenant) };
});

// PILOT-B1, part widget: the REST paths of the chat on widget.<platform>, their tokens and limits, and the stream.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const HOUR_MS = 3_600_000;
const WIDGET = "http://widget.localhost:3000";

afterAll(async () => {
  await owner.$disconnect();
});

const WIDGET_SAVE = "mutation($input: WidgetInput!) { widgetSave(input: $input) { channelAccount { id publicKey } errors { code } } }";
const ACCEPT = "mutation($id: ID!) { conversationAccept(id: $id) { errors { code } } }";
const SEND = "mutation($id: ID!, $body: String!) { messageSend(conversationId: $id, body: $body) { message { body } errors { code } } }";
const NOTE = "mutation($id: ID!, $body: String!) { messageAddInternal(conversationId: $id, body: $body) { errors { code } } }";

interface Company {
  slug: string;
  id: string;
  login: TestLogin;
  key: string;
  widgetId: string;
}

let alpha: Company;
let beta: Company;

async function companyWithWidget(name: string): Promise<Company> {
  const login = await createLogin(owner, name);
  const company = await createStaffCompany(owner, login);
  const saved = (await staff(company.slug, login.cookie, WIDGET_SAVE, { input: { name: "Website", allowedOrigins: ["https://www.example.com"] } })).data!.widgetSave.channelAccount;
  return { ...company, login, key: saved.publicKey, widgetId: saved.id };
}

/** The JSON body of an answer, as tests read it. */
type Body = NonNullable<Answer["data"]>;

/** A different documentation address for each test, so limits per IP never meet. */
let nextIp = 1;
const anIp = () => `198.51.${Math.floor(nextIp / 250)}.${(nextIp++ % 250) + 1}`;

function request(path: string, init: { method?: string; token?: string; body?: unknown; ip?: string; host?: string; origin?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": init.ip ?? anIp() };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.origin) headers.origin = init.origin;
  return new Request(`${init.host ?? WIDGET}${path}`, { method: init.method ?? (init.body === undefined ? "GET" : "POST"), headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
}

async function session(company: Company, extra: Record<string, unknown> = {}, ip = anIp(), now = new Date()) {
  const answer = await startWidgetSession(request("/widget/sessions", { body: { public_key: company.key, ...extra }, ip }), now);
  return { status: answer.status, body: (await answer.json()) as Body, retryAfter: answer.headers.get("retry-after") };
}

async function tokenOf(company: Company, now = new Date()) {
  const started = await session(company, {}, anIp(), now);
  expect(started.status).toBe(201);
  return started.body.session_token as string;
}

async function say(token: string, body: string, clientId = newId(), now = new Date()) {
  const answer = await sendWidgetMessage(request("/widget/messages", { token, body: { client_id: clientId, body } }), now);
  return { status: answer.status, body: (await answer.json()) as Body };
}

async function messagesOf(token: string, cursor?: string) {
  const answer = await listWidgetMessages(request(`/widget/messages${cursor ? `?cursor=${cursor}` : ""}`, { token }));
  return { status: answer.status, body: (await answer.json()) as { data: { id: string; body: string; author: string; author_name?: string }[]; has_more: boolean } };
}

/** Sets the attempts of a limit in the current window, as many requests before this one would. */
async function alreadyCounted(key: string, attempts: number, now = new Date()) {
  const start = windowStart(now, HOUR_MS);
  await owner.rateLimit.upsert({ where: { key_windowStart: { key, windowStart: start } }, create: { id: newId(), key, windowStart: start, attempts }, update: { attempts } });
}

beforeAll(async () => {
  alpha = await companyWithWidget("Wanda Widget");
  beta = await companyWithWidget("Bert Beta");
});

const MINUTE_MS = 60_000;
/** Time a test of a limit per minute needs to stay inside one clock minute. */
const MINUTE_LEFT_MS = 10_000;

/**
 * Waits for the next minute when little of this one is left. Limits per minute count in windows of a clock minute, and
 * requests that straddle its turn split into two windows: the eleventh message passed once on CI.
 */
/**
 * The middle of the hour of now. A test that fills an hourly limit with alreadyCounted and then asks the limiter runs
 * all of it at this time: on the clock of the run, the hour could end between the two (#619, a run at 17:59:55 UTC).
 */
function midHour(): Date {
  return new Date(windowStart(new Date(), HOUR_MS).getTime() + HOUR_MS / 2);
}

async function insideOneMinute() {
  const left = MINUTE_MS - (Date.now() % MINUTE_MS);
  if (left < MINUTE_LEFT_MS) await new Promise((resolve) => setTimeout(resolve, left + 100));
}

describe("the chat of a company that is closing (#325)", () => {
  it("is not available: no session, and the page of its button finds no widget", async () => {
    const closing = await companyWithWidget("Cora Closing");
    expect((await session(closing)).status).toBe(201);
    for (const status of ["closing", "purging", "deleted"]) {
      await owner.tenant.update({ where: { id: closing.id }, data: { status } });
      expect((await session(closing)).status, status).toBe(404);
      expect(await publicWidget(closing.key), status).toBeNull();
    }
  });
});

describe("a widget session", () => {
  it("is answered only on widget.<platform>, and only for a known key of a switched-on widget", async () => {
    expect((await startWidgetSession(request("/widget/sessions", { body: { public_key: alpha.key }, host: "http://localhost:3000" }))).status).toBe(404);
    expect((await session(alpha, { public_key: "wk_unknown" })).status).toBe(404);
    const off = await companyWithWidget("Otto Off");
    await owner.channelAccount.update({ where: { id: off.widgetId }, data: { active: false } });
    expect((await session(off)).status).toBe(404);
  });

  // PILOT-B11, done when 10: the demo company has no chat, also for a token given before.
  it("is answered 404 for the demo company", async () => {
    const shown = await companyWithWidget("Dina Demo");
    const token = await tokenOf(shown);
    await owner.tenant.update({ where: { id: shown.id }, data: { isDemo: true } });
    expect((await session(shown)).status).toBe(404);
    expect((await messagesOf(token)).status).toBe(404);
  });

  it("gives a token with the name, greeting and color of the company, and stores nothing yet", async () => {
    const before = await owner.conversation.count({ where: { tenantId: alpha.id } });
    const started = await session(alpha, {}, anIp());
    expect(started.status).toBe(201);
    expect(started.body).toMatchObject({ company_name: expect.stringContaining("Company"), ai_answers: false, only_person: false });
    expect(started.body.conversation_id).toBeUndefined();
    expect(await owner.conversation.count({ where: { tenantId: alpha.id } })).toBe(before);
  });

  it("marks the widget as seen when its chat opens on an allowed website", async () => {
    await startWidgetSession(request("/widget/sessions", { body: { public_key: alpha.key }, origin: "https://evil.example" }));
    expect((await owner.channelAccount.findUniqueOrThrow({ where: { id: alpha.widgetId } })).lastSeenAt).toBeNull();
    await startWidgetSession(request("/widget/sessions", { body: { public_key: alpha.key }, origin: "https://www.example.com" }));
    expect((await owner.channelAccount.findUniqueOrThrow({ where: { id: alpha.widgetId } })).lastSeenAt).not.toBeNull();
  });

  it("marks the widget as seen from the page that the chat frame names, as the frame sends from the widget host", async () => {
    const company = await companyWithWidget("Pia Page");
    const seen = async () => (await owner.channelAccount.findUniqueOrThrow({ where: { id: company.widgetId } })).lastSeenAt;
    await startWidgetSession(request("/widget/sessions", { body: { public_key: company.key, page_origin: "https://evil.example" }, origin: WIDGET }));
    expect(await seen()).toBeNull();
    await startWidgetSession(request("/widget/sessions", { body: { public_key: company.key, page_origin: "https://www.example.com" }, origin: WIDGET }));
    expect(await seen()).not.toBeNull();
  });

  it("resumes with an earlier token: the same visitor and conversation", async () => {
    const token = await tokenOf(alpha);
    const { body } = await say(token, "Hello again");
    const resumed = await session(alpha, { resume_token: token });
    expect(resumed.body.conversation_id).toBe(body.id && (await owner.message.findUniqueOrThrow({ where: { id: body.id } })).conversationId);
    expect((await messagesOf(resumed.body.session_token)).body.data.map((message) => message.body)).toEqual(["Hello again"]);
  });

  it("ends after 30 days", async () => {
    const token = await tokenOf(alpha);
    const later = new Date(Date.now() + (VISITOR_SESSION_DAYS + 1) * 24 * HOUR_MS);
    expect((await listWidgetMessages(request("/widget/messages", { token }), later)).status).toBe(401);
  });

  it("ends 30 days after it started, also when it was resumed in between (#112)", async () => {
    const started = new Date();
    const token = await tokenOf(alpha);
    const resumedAt = new Date(started.getTime() + (VISITOR_SESSION_DAYS - 1) * 24 * HOUR_MS);
    const resumed = await session(alpha, { resume_token: token }, anIp(), resumedAt);
    expect(resumed.status).toBe(201);
    const after = new Date(started.getTime() + (VISITOR_SESSION_DAYS + 1) * 24 * HOUR_MS);
    expect((await listWidgetMessages(request("/widget/messages", { token: resumed.body.session_token as string }), after)).status).toBe(401);
  });
});

describe("messages", () => {
  it("creates the conversation with the first message, and the same client_id again is stored once", async () => {
    const token = await tokenOf(alpha);
    const clientId = newId();
    const first = await say(token, "Do you work on Sundays?", clientId);
    expect(first).toMatchObject({ status: 201, body: { client_id: clientId, author: "visitor", body: "Do you work on Sundays?", state: "done" } });
    const again = await say(token, "Do you work on Sundays?", clientId);
    expect(again.body.id).toBe(first.body.id);
    expect((await messagesOf(token)).body.data).toHaveLength(1);
  });

  it("loads the new conversation after a closed one, also with a cursor of the old one", async () => {
    const token = await tokenOf(alpha);
    const old = await say(token, "First question");
    const oldConversation = (await owner.message.findUniqueOrThrow({ where: { id: old.body.id } })).conversationId;
    // The conversation closed meanwhile (resolved, then its reopen window passed); the visitor writes again.
    await owner.conversation.update({ where: { id: oldConversation }, data: { status: "closed" } });
    const fresh = await say(token, "A new question");
    expect((await owner.message.findUniqueOrThrow({ where: { id: fresh.body.id } })).conversationId).not.toBe(oldConversation);
    // The page still holds the last message of the old conversation as its cursor.
    expect((await messagesOf(token, old.body.id)).body.data.map((message) => message.body)).toContain("A new question");
  });

  it("refuses a limit that is not a whole number from 1 (#112)", async () => {
    const token = await tokenOf(alpha);
    for (const limit of ["0", "-1", "two", "1.5"]) {
      expect((await listWidgetMessages(request(`/widget/messages?limit=${limit}`, { token }))).status).toBe(400);
    }
    expect((await listWidgetMessages(request("/widget/messages?limit=500", { token }))).status).toBe(200);
  });

  it("refuses an empty or too long message", async () => {
    const token = await tokenOf(alpha);
    expect((await say(token, "   ")).status).toBe(400);
    expect((await say(token, "x".repeat(2001))).body).toMatchObject({ status: 400, code: "VALIDATION", reason: "too_long" });
  });

  it("shows the answer of a person with their first name, never an internal note, and loads what came after a message", async () => {
    const token = await tokenOf(alpha);
    const first = await say(token, "Can someone help?");
    const conversationId = (await owner.message.findUniqueOrThrow({ where: { id: first.body.id } })).conversationId;
    await staff(alpha.slug, alpha.login.cookie, ACCEPT, { id: conversationId });
    await staff(alpha.slug, alpha.login.cookie, NOTE, { id: conversationId, body: "Internal: call the plumber" });
    await staff(alpha.slug, alpha.login.cookie, SEND, { id: conversationId, body: "Yes, I can." });
    const all = (await messagesOf(token)).body.data;
    expect(all.map((message) => [message.author, message.author_name ?? null, message.body])).toEqual([
      ["visitor", null, "Can someone help?"],
      ["person", "Wanda", "Yes, I can."],
    ]);
    expect((await messagesOf(token, first.body.id)).body.data.map((message) => message.body)).toEqual(["Yes, I can."]);
  });

  it("allows 10 messages a minute per visitor, then answers 429 with Retry-After", async () => {
    await insideOneMinute();
    const token = await tokenOf(alpha);
    for (let index = 0; index < MESSAGES_PER_VISITOR_MINUTE; index++) expect((await say(token, `Message ${index}`)).status).toBe(201);
    const answer = await sendWidgetMessage(request("/widget/messages", { token, body: { client_id: newId(), body: "One more" } }));
    expect(answer.status).toBe(429);
    expect(Number(answer.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

describe("asking for a person", () => {
  // PILOT-B3.5: the visitor reads whether the office is open now, or when it opens next.
  it("says whether the office is open, and when it opens next", async () => {
    const office = await companyWithWidget("Otto Office");
    const nineToFive = [{ from: "09:00", to: "17:00" }];
    const weekly = { mon: nineToFive, tue: nineToFive, wed: nineToFive, thu: nineToFive, fri: nineToFive, sat: nineToFive, sun: nineToFive };
    await owner.location.updateMany({ where: { tenantId: office.id }, data: { timeZone: "America/Chicago", businessHours: { weekly, exceptions: [] } } });
    const token = await tokenOf(office);
    await say(token, "Hello");
    const tomorrow = new Date(Date.now() + 24 * HOUR_MS).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
    const at = (time: string, offset: string) => new Date(`${tomorrow}T${time}:00${offset}`);
    const ask = async (now: Date) => (await askForPerson(request("/widget/person", { token, method: "POST" }), now)).json();
    // Chicago is at -06:00 in winter and -05:00 in summer: 15:30 UTC is open in both, 01:00 UTC of the next day is closed.
    expect(await ask(at("15:30", "Z"))).toEqual({ is_open: true, contact_needed: true });
    const closed = await ask(at("23:30", "-06:00"));
    expect(closed).toMatchObject({ is_open: false, contact_needed: true });
    const opens = new Date(closed.opens_at as string);
    expect(opens.toLocaleString("en-US", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })).toBe("09:00");
    expect(opens.getTime() - at("23:30", "-06:00").getTime()).toBeLessThan(10 * HOUR_MS);
  });
});

describe("another company and another visitor", () => {
  it("never reach a conversation of this one through any widget path", async () => {
    const mine = await tokenOf(alpha);
    const sent = await say(mine, "Only for Alpha");
    const theirs = await tokenOf(beta);
    const other = await tokenOf(alpha);

    for (const token of [theirs, other]) {
      expect((await messagesOf(token)).body.data).toEqual([]);
      expect((await messagesOf(token, sent.body.id)).body.data).toEqual([]);
      await say(token, "Hello");
      const person = await askForPerson(request("/widget/person", { token, method: "POST" }));
      expect(person.status).toBe(200);
      expect((await saveWidgetContact(request("/widget/contact", { token, body: { name: "Mallory" } }))).status).toBe(200);
    }
    const alphaConversation = (await owner.message.findUniqueOrThrow({ where: { id: sent.body.id } })).conversationId;
    expect(await owner.message.count({ where: { conversationId: alphaConversation } })).toBe(1);
    expect((await owner.conversation.findUniqueOrThrow({ where: { id: alphaConversation } })).visitorName).toBeNull();
    expect(await owner.message.count({ where: { tenantId: beta.id, body: "Only for Alpha" } })).toBe(0);
  });

  it("cannot use a token whose content was changed", async () => {
    const token = await tokenOf(alpha);
    const [payload, signature] = token.split(".");
    const changed = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url").toString()), ch: beta.widgetId })).toString("base64url");
    expect((await listWidgetMessages(request("/widget/messages", { token: `${changed}.${signature}` }))).status).toBe(401);
    expect((await listWidgetMessages(request("/widget/messages"))).status).toBe(401);
  });

  it("answers a token whose content is not an object as an unknown one, not with an error", async () => {
    const notObject = `${Buffer.from("null").toString("base64url")}.x`;
    expect((await listWidgetMessages(request("/widget/messages", { token: notObject }))).status).toBe(401);
    expect((await session(alpha, { resume_token: notObject })).status).toBe(201);
  });

});

// A proof of PROOF_BITS takes about a million hashes, and how many is luck: a slow runner took 33 s for two. Tests
// that solve proofs get this long.
const PROOF_TEST_MS = 120_000;

describe("limits of sessions", () => {
  it("needs a proof of work above 10 sessions of one IP, and refuses above 30", async () => {
    const ip = anIp();
    const at = midHour();
    for (let index = 0; index < PROOF_ABOVE_IP_HOUR; index++) expect((await session(alpha, {}, ip, at)).status).toBe(201);
    const asked = await session(alpha, {}, ip, at);
    expect(asked.body).toMatchObject({ status: 429, reason: "proof_needed", challenge: { bits: expect.any(Number) } });
    const { challenge, bits } = asked.body.challenge as { challenge: string; bits: number };
    const nonce = solveProof(challenge, bits);
    // A nonce that does not solve it: nearly every one, so the first such of a few tries.
    const wrong = ["a", "b", "c", "d"].find((candidate) => !solvedProofEnds(challenge, candidate, at))!;
    expect((await session(alpha, { proof: { challenge, nonce: wrong } }, ip, at)).body.reason).toBe("proof_needed");
    expect((await session(alpha, { proof: { challenge, nonce } }, ip, at)).status).toBe(201);
    expect((await session(alpha, { proof: { challenge, nonce } }, ip, at)).body.reason).toBe("proof_needed");

    await alreadyCounted(`widget-session:ip:${ip}`, SESSIONS_PER_IP_HOUR, at);
    const refused = await session(alpha, {}, ip, at);
    expect(refused.status).toBe(429);
    expect(refused.body.reason).toBeUndefined();
    expect(Number(refused.retryAfter)).toBeGreaterThan(0);
  }, PROOF_TEST_MS);

  it("uses a solved proof once, also when it is sent again in the next hour", async () => {
    const company = await companyWithWidget("Hana Hour");
    const ip = anIp();
    // Two minutes before the end of an hour: the challenge is still valid in the next one.
    const before = new Date(windowStart(new Date(), HOUR_MS).getTime() + HOUR_MS - 2 * 60_000);
    const after = new Date(before.getTime() + 3 * 60_000);
    for (const at of [before, after]) await alreadyCounted(`widget-session:ip:${ip}`, PROOF_ABOVE_IP_HOUR, at);
    const { challenge, bits } = (await session(company, {}, ip, before)).body.challenge as { challenge: string; bits: number };
    const proof = { challenge, nonce: solveProof(challenge, bits) };
    expect((await session(company, { proof }, ip, before)).status).toBe(201);
    expect((await session(company, { proof }, ip, after)).body.reason).toBe("proof_needed");
  }, PROOF_TEST_MS);

  it("takes nothing from the sessions of the company for an address above its limit", async () => {
    const company = await companyWithWidget("Ivo Ip");
    const ip = anIp();
    const at = midHour();
    await alreadyCounted(`widget-session:ip:${ip}`, SESSIONS_PER_IP_HOUR, at);
    expect((await session(company, {}, ip, at)).status).toBe(429);
    expect(await owner.rateLimit.findFirst({ where: { key: `widget-session:company:${company.id}` } })).toBeNull();
  });

  it("asks every address for a proof above half the hourly sessions of the company", async () => {
    const company = await companyWithWidget("Petra Proof");
    const at = midHour();
    await alreadyCounted(`widget-session:company:${company.id}`, PROOF_ABOVE_COMPANY_HOUR, at);
    expect((await session(company, {}, anIp(), at)).body.reason).toBe("proof_needed");
  });

  it("offers only the person button above the hourly sessions of a company, from many addresses, and tells the owner once", async () => {
    const company = await companyWithWidget("Sam Spike");
    const at = midHour();
    await alreadyCounted(`widget-session:company:${company.id}`, SESSIONS_PER_COMPANY_HOUR, at);
    for (let index = 0; index < 2; index++) {
      const asked = await session(company, {}, anIp(), at);
      const { challenge, bits } = asked.body.challenge as { challenge: string; bits: number };
      const started = await session(company, { proof: { challenge, nonce: solveProof(challenge, bits) } }, anIp(), at);
      expect(started.body.only_person).toBe(true);
    }
    expect(await owner.outboxEvent.count({ where: { tenantId: company.id, eventType: CHAT_SPIKE_EVENT } })).toBe(1);
  }, PROOF_TEST_MS);

  it("keeps the visitor's request when telling the owner fails, and tells the owner with the next request (#112)", async () => {
    const company = await companyWithWidget("Fay Failing");
    const at = midHour();
    const token = await tokenOf(company, at);
    await alreadyCounted(`widget-message:company:${company.id}`, VISITOR_MESSAGES_PER_COMPANY_HOUR, at);
    const publish = vi.spyOn(eventBus(), "publish").mockRejectedValueOnce(new Error("The outbox is down."));
    try {
      expect((await say(token, "Hello", newId(), at)).body).toMatchObject({ status: 429, reason: "person_only" });
    } finally {
      publish.mockRestore();
    }
    expect(await owner.outboxEvent.count({ where: { tenantId: company.id, eventType: CHAT_SPIKE_EVENT } })).toBe(0);
    expect((await say(token, "Hello again", newId(), at)).body).toMatchObject({ status: 429, reason: "person_only" });
    expect(await owner.outboxEvent.count({ where: { tenantId: company.id, eventType: CHAT_SPIKE_EVENT } })).toBe(1);
  });

  it("takes nothing from the messages of the company for a visitor above their limit", async () => {
    await insideOneMinute();
    const company = await companyWithWidget("Vera Visitor");
    const token = await tokenOf(company);
    for (let index = 0; index < MESSAGES_PER_VISITOR_MINUTE; index++) expect((await say(token, `Message ${index}`)).status).toBe(201);
    expect((await say(token, "One too many")).status).toBe(429);
    const counted = await owner.rateLimit.findFirst({ where: { key: `widget-message:company:${company.id}` } });
    expect(counted?.attempts).toBe(MESSAGES_PER_VISITOR_MINUTE);
  });

  it("refuses visitor messages above the hourly limit of the company with person_only", async () => {
    const company = await companyWithWidget("Mia Many");
    const at = midHour();
    const token = await tokenOf(company, at);
    await alreadyCounted(`widget-message:company:${company.id}`, VISITOR_MESSAGES_PER_COMPANY_HOUR, at);
    expect((await say(token, "Hello", newId(), at)).body).toMatchObject({ status: 429, reason: "person_only" });
    expect(await owner.outboxEvent.count({ where: { tenantId: company.id, eventType: CHAT_SPIKE_EVENT } })).toBe(1);
  });
});

/**
 * Runs the conversation handlers of the worker for the new events of a company, from their rows in outbox_event. Every
 * test file shares the queue, and draining it here would take the events of other files, and theirs ours. So the test
 * calls the handlers itself and leaves the queue alone.
 */
async function announce(tenantId: string, skip: Set<string>) {
  const handlers = new Map<string, EventHandler[]>();
  const bus = { on: (type: string, handler: EventHandler) => void handlers.set(type, [...(handlers.get(type) ?? []), handler]) } as unknown as EventBus;
  registerConversationHandlers(bus);
  const rows = await owner.outboxEvent.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } });
  for (const row of rows.filter((outboxRow) => !skip.has(outboxRow.id))) {
    const payload = row.payload as { occurredAt: string; data: Record<string, unknown> };
    const event: DomainEvent = { id: row.id, type: row.eventType, tenantId: row.tenantId, occurredAt: new Date(payload.occurredAt), entity: { type: row.entityType, id: row.entityId }, data: payload.data };
    for (const handler of handlers.get(row.eventType) ?? []) await handler(event);
  }
}

describe("the stream", () => {
  it("stops listening when the visitor left before it started (#112)", async () => {
    const token = await tokenOf(alpha);
    const stops: string[] = [];
    const live = liveUpdates();
    const original = live.listen.bind(live);
    const listen = vi.spyOn(live, "listen").mockImplementation(async (tenantId, topic, onMessage) => {
      const stop = await original(tenantId, topic, onMessage);
      return async () => {
        stops.push(topic);
        await stop();
      };
    });
    try {
      const controller = new AbortController();
      controller.abort();
      const answer = await streamWidget(new Request(`${WIDGET}/widget/stream`, { headers: { authorization: `Bearer ${token}` }, signal: controller.signal }));
      await answer.body!.getReader().read().catch(() => undefined);
      await vi.waitFor(() => expect(stops).toHaveLength(1));
    } finally {
      listen.mockRestore();
    }
  });

  // Code review of #324 (#337): a reader that cancels while the listener is still being set up stops it too.
  it("stops listening when the reader cancels before it started", async () => {
    const token = await tokenOf(alpha);
    const stops: string[] = [];
    let ready!: () => void;
    const started = new Promise<void>((resolve) => (ready = resolve));
    let open!: () => void;
    const opened = new Promise<void>((resolve) => (open = resolve));
    const live = liveUpdates();
    const original = live.listen.bind(live);
    const listen = vi.spyOn(live, "listen").mockImplementation(async (tenantId, topic, onMessage) => {
      ready();
      await opened;
      const stop = await original(tenantId, topic, onMessage);
      return async () => {
        stops.push(topic);
        await stop();
      };
    });
    try {
      const answer = await streamWidget(new Request(`${WIDGET}/widget/stream`, { headers: { authorization: `Bearer ${token}` } }));
      await started;
      await answer.body!.cancel();
      open();
      await vi.waitFor(() => expect(stops).toHaveLength(1));
    } finally {
      listen.mockRestore();
    }
  });

  it("names each new message of the visitor's conversation, and no internal note", async () => {
    const token = await tokenOf(alpha);
    const first = await say(token, "Is the stream on?");
    const conversationId = (await owner.message.findUniqueOrThrow({ where: { id: first.body.id } })).conversationId;
    // Events from before the stream opens stay unannounced, so the stream shows only what comes after.
    const before = new Set((await owner.outboxEvent.findMany({ where: { tenantId: alpha.id }, select: { id: true } })).map((row) => row.id));
    const controller = new AbortController();
    const answer = await streamWidget(new Request(`${WIDGET}/widget/stream`, { headers: { authorization: `Bearer ${token}` }, signal: controller.signal }));
    expect(answer.headers.get("content-type")).toBe("text/event-stream");
    const reader = answer.body!.getReader();
    const decoder = new TextDecoder();
    let text = decoder.decode((await reader.read()).value);

    const otherToken = await tokenOf(alpha);
    await say(otherToken, "Another visitor");
    await staff(alpha.slug, alpha.login.cookie, ACCEPT, { id: conversationId });
    await staff(alpha.slug, alpha.login.cookie, NOTE, { id: conversationId, body: "Not for the visitor" });
    const reply = (await staff(alpha.slug, alpha.login.cookie, SEND, { id: conversationId, body: "It is." })).data!.messageSend;
    expect(reply.errors).toEqual([]);
    await announce(alpha.id, before);

    const replyId = (await owner.message.findFirstOrThrow({ where: { conversationId, body: "It is." } })).id;
    const noteId = (await owner.message.findFirstOrThrow({ where: { conversationId, body: "Not for the visitor" } })).id;
    const deadline = Date.now() + 5_000;
    while (!text.includes(replyId) && Date.now() < deadline) {
      const part = await Promise.race([reader.read(), new Promise<null>((resolve) => setTimeout(() => resolve(null), 500))]);
      if (part && part.value) text += decoder.decode(part.value);
    }
    controller.abort();
    expect(text).toContain(`event: message\ndata: {"id":"${replyId}"}`);
    expect(text).not.toContain(noteId);
    expect(text.match(/event: message/g)).toHaveLength(1);
  });
});

describe("the stream of an open chat", () => {
  it("asks the database once for another visitor's conversation, not once per message of it (#103)", async () => {
    const company = await companyWithWidget("Otto Open");
    const token = await tokenOf(company);
    await say(token, "Mine");
    const otherToken = await tokenOf(company);
    await say(otherToken, "Theirs 1");
    const before = new Set((await owner.outboxEvent.findMany({ where: { tenantId: company.id }, select: { id: true } })).map((row) => row.id));
    for (const body of ["Theirs 2", "Theirs 3", "Theirs 4"]) await say(otherToken, body);

    const controller = new AbortController();
    const answer = await streamWidget(new Request(`${WIDGET}/widget/stream`, { headers: { authorization: `Bearer ${token}` }, signal: controller.signal }));
    await answer.body!.getReader().read();
    vi.mocked(withTenant).mockClear();
    await announce(company.id, before);
    await new Promise((resolve) => setTimeout(resolve, 300));
    controller.abort();
    expect(vi.mocked(withTenant).mock.calls.filter(([tenantId]) => tenantId === company.id)).toHaveLength(1);
  });
});

describe("the chat page", () => {
  it("may be shown in a frame only by the allowed websites of its widget", async () => {
    expect(frameAncestors((await publicWidget(alpha.key))!.allowedOrigins)).toBe("frame-ancestors https://www.example.com");
    expect(frameAncestors([])).toBe("frame-ancestors 'none'");
    expect(await publicWidget("wk_unknown")).toBeNull();
  });
});
