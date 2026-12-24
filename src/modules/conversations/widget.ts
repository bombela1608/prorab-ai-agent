import { z } from "zod";
import { clientIp } from "@/platform/auth/request";
import { defineCommand, executeCommand, ok, type Command, type CommandResult } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { eventBus } from "@/platform/events";
import { requestHost, widgetHost } from "@/platform/hosts";
import { isUuid, newId } from "@/platform/ids";
import { liveUpdates } from "@/platform/live";
import { errorFields, log } from "@/platform/log";
import { PROBLEM_TYPE } from "@/platform/request";
import { countAttempt, forgetAttempt, ipSubject, secondsLeft } from "@/platform/rate-limit";
import { asSystem, SERVING_STATUS, withTenant } from "@/platform/tenancy";
import { aiOff, officeState } from "@/modules/ai/availability";
import { CONVERSATION_TOPIC } from "./live";
import { WEB } from "./rules";
import { proofChallenge, readVisitorToken, solvedProofEnds, visitorHash, visitorToken, widgetKeys } from "./tokens";
import { BOOKING_KIND, missingOf, PROPOSAL_KIND, widgetProposal, type ContactField, type ProposalCard } from "./proposal";
import { confirmProposal, expireProposal } from "./book";
import { receiveVisitorMessage, requestPerson, saveVisitorContact, visitorContext, VISITOR_ACCESS } from "./visitor";
import { HOUR_MS, MINUTE_MS } from "@/platform/time/units";

// The REST paths of the chat widget (PILOT-B1, docs/api/openapi.yaml "Chat widget"). They answer only on the hostname
// widget.<platform>. The widget key is public and no access control; the visitor token names one visitor of one widget.

// Limits of the chat: the values of the pilot in docs/milestones/README.md.
/** New chat sessions per IP in an hour. */
export const SESSIONS_PER_IP_HOUR = 30;
/** Above this many sessions of one IP in an hour, a new session needs a proof of work. */
export const PROOF_ABOVE_IP_HOUR = 10;
/** New chat sessions per company in an hour. Above it the chat offers only the button for a person. */
export const SESSIONS_PER_COMPANY_HOUR = 300;
/** Above half the hourly sessions of the company, a new session needs a proof of work. */
export const PROOF_ABOVE_COMPANY_HOUR = SESSIONS_PER_COMPANY_HOUR / 2;
/** Messages of one visitor in a minute and in an hour. */
export const MESSAGES_PER_VISITOR_MINUTE = 10;
export const MESSAGES_PER_VISITOR_HOUR = 60;
/** Visitor messages of a company in an hour. Above it the chat offers only the button for a person. */
export const VISITOR_MESSAGES_PER_COMPANY_HOUR = 1000;
/** A sign of life on the stream, so the browser and the load balancer keep it open. */
export const STREAM_HEARTBEAT_MS = 15_000;
/**
 * Conversations whose owner an open stream remembers, so messages of other visitors run no query. Enough for a busy
 * hour of a company; a forgotten one costs one query again.
 */
const CONVERSATIONS_KEPT = 1000;
/** Messages in one answer of GET /widget/messages. As every page of a list. */
const MESSAGES_PAGE = 50;

/** The event of a company above its hourly chat limits. PILOT-B10 tells the owner with the topic chat_spike. */
export const CHAT_SPIKE_EVENT = "channel_account.chat_spike";

const BEARER = /^Bearer (.+)$/;

function problem(status: number, code: string, title: string, extra: Record<string, unknown> = {}, retryAfter?: number): Response {
  return new Response(JSON.stringify({ type: "about:blank", title, status, code, ...extra }), {
    status,
    headers: { "content-type": PROBLEM_TYPE, ...(retryAfter ? { "retry-after": String(retryAfter) } : {}) },
  });
}

const notFound = () => problem(404, "NOT_FOUND", "No widget has this key.");
const unauthorized = () => problem(401, "UNAUTHENTICATED", "The visitor token is missing, wrong or expired.");
const tooMany = (now: Date, windowMs: number, reason?: string) =>
  problem(429, "RATE_LIMITED", "Too many requests. Try again later.", reason ? { reason } : {}, secondsLeft(now, windowMs));

/** HTTP status of the errors of a refused command, as "REST conventions" in docs/api/README.md maps them. */
function refusal(errors: UserError[]): Response {
  const [first] = errors;
  const status = first.code === "VALIDATION" ? 400 : first.code === "FORBIDDEN" ? 403 : first.code === "NOT_FOUND" ? 404 : 409;
  return problem(status, first.code, first.message, { ...(first.reason ? { reason: first.reason } : {}), errors });
}

async function bodyOf(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A widget that answers: its key is known, it is switched on, and its company works. */
interface Widget {
  id: string;
  tenantId: string;
  allowedOrigins: string[];
  settings: { greeting?: string | null; color?: string | null };
  companyName: string;
}

async function widgetBy(where: { publicKey: string } | { id: string }): Promise<Widget | null> {
  const row = await asSystem((tx) =>
    tx.channelAccount.findFirst({ where: { ...where, kind: WEB, active: true }, select: { id: true, tenantId: true, allowedOrigins: true, settings: true, tenant: { select: { legalName: true, status: true, isDemo: true } } } }),
  );
  // A company that is closing, being deleted or deleted is "Not available": its button goes away (#325). The demo
  // company has no chat (PILOT-B11).
  if (!row || row.tenant.status !== SERVING_STATUS || row.tenant.isDemo) return null;
  return { id: row.id, tenantId: row.tenantId, allowedOrigins: row.allowedOrigins, settings: (row.settings ?? {}) as Widget["settings"], companyName: row.tenant.legalName };
}

/** The checks of every widget path: the hostname and the keys. Null when the request may go on. */
export function hostRefusal(request: Request): Response | null {
  if (requestHost(request) !== widgetHost()) return notFound();
  if (widgetKeys().length === 0) return notFound();
  return null;
}

/** The widget and visitor of the bearer token, or the answer that refuses the request. */
async function visitorOf(request: Request, now: Date): Promise<{ widget: Widget; hash: string } | Response> {
  const refused = hostRefusal(request);
  if (refused) return refused;
  const token = BEARER.exec(request.headers.get("authorization") ?? "")?.[1];
  const visitor = token ? readVisitorToken(token, now) : null;
  if (!visitor) return unauthorized();
  const widget = await widgetBy({ id: visitor.channelId });
  return widget ? { widget, hash: visitorHash(visitor.visitorId) } : notFound();
}

/** Tells PILOT-B10 once per hour that the chat of a company is above its limits. */
const reportChatSpike = defineCommand({
  name: "channel.chatSpike",
  permission: VISITOR_ACCESS,
  input: z.object({ channelId: z.uuid() }),
  async run(scope, { channelId }): Promise<CommandResult<{ id: string }>> {
    await eventBus().publish(scope.tx, { id: newId(), type: CHAT_SPIKE_EVENT, tenantId: scope.tenantId, occurredAt: scope.now, entity: { type: "channel_account", id: channelId }, data: {} });
    return ok({ id: channelId });
  },
});

/** Marks the widget as seen on an allowed website, for the settings page of the owner. */
const markWidgetSeen = defineCommand({
  name: "channel.widgetSeen",
  permission: VISITOR_ACCESS,
  input: z.object({ channelId: z.uuid() }),
  async run(scope, { channelId }): Promise<CommandResult<{ id: string }>> {
    await scope.tx.channelAccount.update({ where: { id: channelId }, data: { lastSeenAt: scope.now } });
    return ok({ id: channelId });
  },
});

/**
 * True when the company is above one of its hourly limits. The first time in an hour, the owner is told. When telling
 * fails, the request of the visitor still gets its answer, and the next request over the limit tells the owner.
 */
async function aboveCompanyLimit(widget: Widget, count: number, limit: number, now: Date): Promise<boolean> {
  if (count <= limit) return false;
  const key = `widget-spike:company:${widget.tenantId}`;
  const told = await asSystem((tx) => countAttempt(tx, key, HOUR_MS, now));
  if (told === 1) {
    log.warn("A chat is above its hourly limits", { tenantId: widget.tenantId, channelId: widget.id });
    const reported = await run(reportChatSpike, widget, now, { channelId: widget.id }).catch((error: unknown) => {
      log.error("The owner was not told that a chat is above its limits", { tenantId: widget.tenantId, channelId: widget.id, error });
      return null;
    });
    if (!reported?.ok) await asSystem((tx) => forgetAttempt(tx, key, HOUR_MS, now));
  }
  return true;
}

const startInput = z.object({
  public_key: z.string().min(1),
  resume_token: z.string().nullish(),
  locale: z.enum(["en", "es"]).nullish(),
  proof: z.object({ challenge: z.string(), nonce: z.string() }).nullish(),
  /** The website that shows the chat, as the frame knows it. The frame itself calls from the widget host. */
  page_origin: z.string().nullish(),
});

/**
 * POST /widget/sessions: a token for the visitor. A valid resume token keeps the visitor and counts no limit. A new
 * session counts against the limits of the IP and the company; above their thresholds it needs a proof of work.
 * Opening the chat stores nothing.
 * Cost: one read of the widget, and for a new session two counting statements, plus one for a proof; the reads of
 * `aiOff`, at most four, for `ai_answers`.
 */
export async function startWidgetSession(request: Request, now: Date = new Date()): Promise<Response> {
  const refused = hostRefusal(request);
  if (refused) return refused;
  const parsed = startInput.safeParse(await bodyOf(request));
  if (!parsed.success) return problem(400, "VALIDATION", "The body needs public_key.");
  const input = parsed.data;
  const widget = await widgetBy({ publicKey: input.public_key });
  if (!widget) return notFound();

  const read = input.resume_token ? readVisitorToken(input.resume_token, now) : null;
  // A token of another widget resumes nothing here.
  const resumed = read && read.channelId === widget.id ? read : null;
  let onlyPerson = false;
  if (!resumed) {
    const ipKey = `widget-session:ip:${ipSubject(clientIp(request))}`;
    const companyKey = `widget-session:company:${widget.tenantId}`;
    // The address first: a refused address takes nothing from the sessions of the company.
    const byIp = await asSystem((tx) => countAttempt(tx, ipKey, HOUR_MS, now));
    if (byIp > SESSIONS_PER_IP_HOUR) return tooMany(now, HOUR_MS);
    const byCompany = await asSystem((tx) => countAttempt(tx, companyKey, HOUR_MS, now));
    if (byIp > PROOF_ABOVE_IP_HOUR || byCompany > PROOF_ABOVE_COMPANY_HOUR) {
      const proof = input.proof;
      // A challenge is used once. It is counted in the window of its own end, not of now, so a challenge sent again in
      // the next hour is still found.
      const ends = proof ? solvedProofEnds(proof.challenge, proof.nonce, now) : null;
      const solved = proof && ends ? (await asSystem((tx) => countAttempt(tx, `widget-proof:${proof.challenge}`, HOUR_MS, ends))) === 1 : false;
      if (!solved) {
        // The request without a proof is not a session: it is counted again when it comes back with one.
        await asSystem(async (tx) => {
          await forgetAttempt(tx, ipKey, HOUR_MS, now);
          await forgetAttempt(tx, companyKey, HOUR_MS, now);
        });
        return problem(429, "RATE_LIMITED", "Solve the challenge and send the request again.", { reason: "proof_needed", challenge: proofChallenge(now) });
      }
    }
    onlyPerson = await aboveCompanyLimit(widget, byCompany, SESSIONS_PER_COMPANY_HOUR, now);
  }
  const { token, visitorId } = visitorToken(widget.id, now, resumed ?? undefined);
  // The chat frame calls from the widget host and names the page it is on; a website could also call itself. Only an
  // allowed website counts. Either may be faked, but it changes nothing but this mark.
  const origin = [request.headers.get("origin"), input.page_origin].find((candidate) => candidate && widget.allowedOrigins.includes(candidate));
  if (origin) await run(markWidgetSeen, widget, now, { channelId: widget.id });
  const conversation = resumed
    ? await withTenant(widget.tenantId, (tx) =>
        tx.conversation.findFirst({ where: { channelAccountId: widget.id, visitorTokenHash: visitorHash(visitorId) }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { id: true } }),
      )
    : null;
  return Response.json(
    {
      session_token: token,
      ...(conversation ? { conversation_id: conversation.id } : {}),
      company_name: widget.companyName,
      greeting: widget.settings.greeting ?? "",
      ...(widget.settings.color ? { color: widget.settings.color } : {}),
      // Whether AI answers now: switched on, in its hours and below its daily cost (PILOT-B3.5).
      ai_answers: !onlyPerson && (await withTenant(widget.tenantId, (tx) => aiOff(tx, widget.tenantId, now))) === null,
      only_person: onlyPerson,
    },
    { status: 201 },
  );
}

/** What a card needs to be shown: the contact the conversation knows, and now. */
interface CardContext {
  missing: ContactField[];
  now: Date;
}

type WidgetRow = { id: string; clientId: string | null; authorType: string; body: string; deliveryState: string; createdAt: Date; kind?: string; data?: unknown };

/**
 * A message as the chat shows it: no internal notes, the author as a word, and the state of its writing. A card of a
 * booking comes as `proposal`; the card of a done booking keeps the id of its proposal (PILOT-B3.6).
 */
function widgetMessage(row: WidgetRow, names: Map<string, string>, authorId: string | null, cards?: CardContext) {
  const author = row.authorType === "customer" ? "visitor" : row.authorType === "staff" ? "person" : row.authorType;
  const state = row.deliveryState === "writing" ? "writing" : row.deliveryState === "dropped" ? "dropped" : "done";
  const name = authorId ? names.get(authorId) : undefined;
  const card = (row.kind === PROPOSAL_KIND || row.kind === BOOKING_KIND) && row.data ? (row.data as ProposalCard & { proposalId?: string }) : null;
  const proposal = card ? widgetProposal(card.proposalId ?? row.id, card, cards?.missing ?? [], cards?.now ?? new Date()) : null;
  return {
    id: row.id,
    ...(row.clientId ? { client_id: row.clientId } : {}),
    author,
    ...(name ? { author_name: name } : {}),
    body: row.body,
    state,
    ...(proposal ? { proposal } : {}),
    created_at: row.createdAt.toISOString(),
  };
}

/** The first name of each staff author: the chat shows "Ines", not the full name or the email. */
async function firstNames(tenantId: string, ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
  if (wanted.length === 0) return new Map();
  return withTenant(tenantId, async (tx) => {
    const rows = await tx.membership.findMany({ where: { id: { in: wanted } }, select: { id: true, employees: { select: { fullName: true }, take: 1 }, user: { select: { fullName: true } } } });
    return new Map(rows.flatMap((row) => {
      const full = row.employees[0]?.fullName ?? row.user?.fullName;
      return full ? [[row.id, full.trim().split(/\s+/)[0]] as [string, string]] : [];
    }));
  });
}

const VISIBLE = { isInternal: false } as const;

/**
 * GET /widget/messages: the messages of the visitor's latest conversation. With `cursor`, those after that message,
 * so the browser loads what it missed after a lost connection, or all of the latest conversation when the cursor is of
 * an earlier one; without it, the latest ones. Oldest first.
 */
export async function listWidgetMessages(request: Request, now: Date = new Date()): Promise<Response> {
  const visitor = await visitorOf(request, now);
  if (visitor instanceof Response) return visitor;
  const params = new URL(request.url).searchParams;
  const cursor = params.get("cursor");
  if (cursor !== null && !isUuid(cursor)) return problem(400, "VALIDATION", "The cursor is not valid.");
  const asked = Number(params.get("limit") ?? MESSAGES_PAGE);
  if (!Number.isInteger(asked) || asked < 1) return problem(400, "VALIDATION", "The limit must be a whole number from 1.");
  const limit = Math.min(asked, MESSAGES_PAGE);
  const { widget, hash } = visitor;
  const page = await withTenant(widget.tenantId, async (tx) => {
    const conversation = await tx.conversation.findFirst({
      where: { channelAccountId: widget.id, visitorTokenHash: hash },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, visitorName: true, visitorPhone: true },
    });
    if (!conversation) return { rows: [], more: false, missing: [] as ContactField[] };
    const missing = missingOf(conversation);
    const where = { conversationId: conversation.id, ...VISIBLE };
    if (cursor) {
      const after = await tx.message.findFirst({ where: { ...where, id: cursor }, select: { createdAt: true, id: true } });
      // A cursor that is not in this conversation is one of an earlier conversation, which closed while the page was
      // open: everything of the new one was missed, so it comes from its start. The browser merges messages by id.
      const rows = await tx.message.findMany({
        where: after ? { ...where, OR: [{ createdAt: { gt: after.createdAt } }, { createdAt: after.createdAt, id: { gt: after.id } }] } : where,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: limit + 1,
      });
      return { rows: rows.slice(0, limit), more: rows.length > limit, missing };
    }
    const rows = await tx.message.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit });
    return { rows: rows.reverse(), more: false, missing };
  });
  const names = await firstNames(widget.tenantId, page.rows.map((row) => (row.authorType === "staff" ? row.authorId : null)));
  const data = page.rows.map((row) => widgetMessage(row, names, row.authorType === "staff" ? row.authorId : null, { missing: page.missing, now }));
  return Response.json({ data, ...(page.more ? { next_cursor: data.at(-1)!.id } : {}), has_more: page.more });
}

/**
 * POST /widget/messages: a message of the visitor. 10 a minute and 60 an hour per visitor; above 1,000 visitor messages
 * of the company in an hour, the chat offers only the button for a person.
 * Cost: three counting statements, then the command.
 */
export async function sendWidgetMessage(request: Request, now: Date = new Date()): Promise<Response> {
  const visitor = await visitorOf(request, now);
  if (visitor instanceof Response) return visitor;
  const { widget, hash } = visitor;
  const body = await bodyOf(request);
  if (!body || typeof body.client_id !== "string" || !isUuid(body.client_id) || typeof body.body !== "string") {
    return problem(400, "VALIDATION", "The body needs client_id and body.");
  }
  // The visitor first: a refused visitor takes nothing from the messages of the company.
  const [minute, hour] = await asSystem(async (tx) => [
    await countAttempt(tx, `widget-message:visitor:${hash}:minute`, MINUTE_MS, now),
    await countAttempt(tx, `widget-message:visitor:${hash}:hour`, HOUR_MS, now),
  ]);
  if (minute > MESSAGES_PER_VISITOR_MINUTE) return tooMany(now, MINUTE_MS);
  if (hour > MESSAGES_PER_VISITOR_HOUR) return tooMany(now, HOUR_MS);
  const company = await asSystem((tx) => countAttempt(tx, `widget-message:company:${widget.tenantId}`, HOUR_MS, now));
  if (await aboveCompanyLimit(widget, company, VISITOR_MESSAGES_PER_COMPANY_HOUR, now)) return tooMany(now, HOUR_MS, "person_only");

  const result = await run(receiveVisitorMessage, widget, now, { channelId: widget.id, visitorHash: hash, clientId: body.client_id, body: body.body });
  if (!result.ok) return refusal(result.errors);
  const { messageId } = result.value as { messageId: string };
  const row = await withTenant(widget.tenantId, (tx) => tx.message.findUniqueOrThrow({ where: { id: messageId } }));
  return Response.json(widgetMessage(row, new Map(), null), { status: 201 });
}

function run(command: Command<unknown, unknown>, widget: Widget, now: Date, input: Record<string, unknown>) {
  return executeCommand(command, visitorContext(widget.tenantId, newId(), now), input, { idempotencyKey: newId() });
}

/** The answer of /widget/person and /widget/contact: whether people answer now, and whether a contact is needed. */
async function personAnswer(widget: Widget, conversationId: string, now: Date): Promise<Response> {
  const { conversation, office } = await withTenant(widget.tenantId, async (tx) => ({
    conversation: await tx.conversation.findUniqueOrThrow({ where: { id: conversationId }, select: { visitorPhone: true, visitorEmail: true } }),
    // The visitor reads whether the office is open now, or when it opens next (PILOT-B3.5).
    office: await officeState(tx, now),
  }));
  return Response.json({
    is_open: office.open,
    ...(office.opensAt ? { opens_at: office.opensAt.toISOString() } : {}),
    contact_needed: !conversation.visitorPhone && !conversation.visitorEmail,
  });
}

/** POST /widget/person: the visitor asks for a person. */
export async function askForPerson(request: Request, now: Date = new Date()): Promise<Response> {
  const visitor = await visitorOf(request, now);
  if (visitor instanceof Response) return visitor;
  const result = await run(requestPerson, visitor.widget, now, { channelId: visitor.widget.id, visitorHash: visitor.hash });
  if (!result.ok) return refusal(result.errors);
  return personAnswer(visitor.widget, (result.value as { conversationId: string }).conversationId, now);
}

/** Refusals of a booking after which the card can no longer book: its time or price is gone. */
const CARD_GONE: ReadonlySet<string> = new Set(["time_gone", "price_changed"]);

/**
 * POST /widget/proposals/{id}/confirm: the button of a card books what it shows (PILOT-B3.6), with name and phone when
 * the conversation does not know them. Answers the message of the booking; a second press answers the same one. A
 * time or price that is gone marks the card expired and answers 409.
 * Cost: the command `conversation.visitor.book`, then one read of the message; after a gone time, one more transaction.
 */
export async function confirmWidgetProposal(request: Request, proposalId: string, now: Date = new Date()): Promise<Response> {
  const visitor = await visitorOf(request, now);
  if (visitor instanceof Response) return visitor;
  if (!isUuid(proposalId)) return problem(404, "NOT_FOUND", "No card has this id.");
  const body = (await bodyOf(request)) ?? {};
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  const { widget, hash } = visitor;
  const result = await run(confirmProposal, widget, now, { channelId: widget.id, visitorHash: hash, proposalId, name: text(body.name), phone: text(body.phone), email: text(body.email) });
  if (!result.ok) {
    if (result.errors.some((error) => error.reason && CARD_GONE.has(error.reason))) {
      await withTenant(widget.tenantId, (tx) => expireProposal({ ...visitorContext(widget.tenantId, newId(), now), tx }, proposalId));
    }
    return refusal(result.errors);
  }
  const row = await withTenant(widget.tenantId, (tx) => tx.message.findUniqueOrThrow({ where: { id: (result.value as { messageId: string }).messageId } }));
  return Response.json(widgetMessage(row, new Map(), null, { missing: [], now }));
}

/** POST /widget/contact: name, phone and email of the visitor. */
export async function saveWidgetContact(request: Request, now: Date = new Date()): Promise<Response> {
  const visitor = await visitorOf(request, now);
  if (visitor instanceof Response) return visitor;
  const body = await bodyOf(request);
  if (!body) return problem(400, "VALIDATION", "The body must be a JSON object.");
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  const result = await run(saveVisitorContact, visitor.widget, now, { channelId: visitor.widget.id, visitorHash: visitor.hash, name: text(body.name), phone: text(body.phone), email: text(body.email) });
  if (!result.ok) return refusal(result.errors);
  return personAnswer(visitor.widget, (result.value as { conversationId: string }).conversationId, now);
}

/**
 * GET /widget/stream: the ids of new and changed messages of the visitor as server-sent events, and a sign of life every
 * 15 seconds. The browser loads each message with GET /widget/messages.
 * Cost: one held listener per open chat; one read for each message of the visitor's conversations, and one for the
 * first message of each other conversation of the company while the chat is open.
 */
export async function streamWidget(request: Request, now: Date = new Date()): Promise<Response> {
  const visitor = await visitorOf(request, now);
  if (visitor instanceof Response) return visitor;
  const { widget, hash } = visitor;
  const encoder = new TextEncoder();
  let stop: (() => Promise<void>) | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  // Ended by the visitor leaving, the reader cancelling or a failed send; also before listen() has resolved (#337).
  let ended = false;
  const end = () => {
    ended = true;
    if (heartbeat) clearInterval(heartbeat);
    void stop?.();
  };
  // Whether a conversation is the visitor's never changes: each one is asked once while the chat is open. At most
  // CONVERSATIONS_KEPT are remembered, the oldest forgotten first.
  const owners = new Map<string, Promise<boolean>>();
  const isTheirs = (conversationId: string): Promise<boolean> => {
    const known = owners.get(conversationId);
    if (known) return known;
    const asked = withTenant(widget.tenantId, (tx) => tx.conversation.count({ where: { id: conversationId, channelAccountId: widget.id, visitorTokenHash: hash } })).then((count) => count > 0);
    owners.set(conversationId, asked);
    asked.catch(() => owners.delete(conversationId));
    if (owners.size > CONVERSATIONS_KEPT) owners.delete(owners.keys().next().value!);
    return asked;
  };
  // A message of the visitor's conversation, and not an internal note.
  const visible = (messageId: string): Promise<boolean> =>
    withTenant(widget.tenantId, (tx) => tx.message.count({ where: { id: messageId, ...VISIBLE, conversation: { channelAccountId: widget.id, visitorTokenHash: hash } } })).then((count) => count > 0);
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (text: string) => {
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          end();
        }
      };
      // The end is registered before the await of listen(): a visitor who leaves during it stops the listener too.
      request.signal.addEventListener("abort", () => {
        end();
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      });
      stop = await liveUpdates().listen(widget.tenantId, CONVERSATION_TOPIC, (message) => {
        if (message.type !== "message") return;
        const shown = message.parentId ? isTheirs(message.parentId).then((theirs) => theirs && visible(message.id)) : visible(message.id);
        void shown
          .then((show) => {
            if (show) send(`event: message\ndata: ${JSON.stringify({ id: message.id })}\n\n`);
          })
          // Logged, not swallowed, so a chat that goes silent says why (#734). Ids only.
          .catch((error: unknown) => log.warn("A live update of the chat could not be read", { tenantId: widget.tenantId, id: message.id, ...errorFields(error) }));
      });
      if (ended || request.signal.aborted) {
        end();
        try {
          controller.close();
        } catch {
          // Already closed.
        }
        return;
      }
      heartbeat = setInterval(() => send(": alive\n\n"), STREAM_HEARTBEAT_MS);
      send(": open\n\n");
    },
    cancel: end,
  });
  return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive" } });
}

/** POST of a widget path of a later phase: 501 NOT_IMPLEMENTED. */
export function laterPhase(request: Request): Response {
  return hostRefusal(request) ?? problem(501, "NOT_IMPLEMENTED", "This part of the chat comes in a later story.");
}

/** The directive that lets only these websites show the chat in a frame. */
export function frameAncestors(allowedOrigins: string[]): string {
  return `frame-ancestors ${allowedOrigins.length > 0 ? allowedOrigins.join(" ") : "'none'"}`;
}

/**
 * The websites a key was ever allowed on, also when its widget is switched off or its company stopped: the page that
 * tells the button to go away may show only there. An unknown key has none.
 * Cost: one read of the widget.
 */
export async function keyOrigins(publicKey: string): Promise<string[]> {
  const row = await asSystem((tx) => tx.channelAccount.findFirst({ where: { publicKey, kind: WEB }, select: { allowedOrigins: true } }));
  return row?.allowedOrigins ?? [];
}

/**
 * What the page of a company needs of its widget: the allowed websites and the main color (PILOT-F1). Null for an
 * unknown or switched-off key, and for a company whose chat does not answer.
 * Cost: one read of the widget.
 */
export async function publicWidget(publicKey: string): Promise<{ allowedOrigins: string[]; color: string | null } | null> {
  const widget = await widgetBy({ publicKey });
  return widget ? { allowedOrigins: widget.allowedOrigins, color: widget.settings.color ?? null } : null;
}

