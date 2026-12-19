import type { ChannelKind, ConversationFilter, InboxRowFragment, ListSort } from "@/generated/graphql/staff";
import { describeFailure, type Outcome } from "@/ui/data/outcome";
import { formatPhone } from "@/ui/format";
import { reasonText, t } from "@/ui/messages";

// Views, links and rules of the inbox of PILOT-F2 that the pages and the client components share.

export type InboxRow = InboxRowFragment;

/** No AI answers before PILOT-B3, so "Return to AI" stays closed with its reason. The server refuses it with ai_off too. */
export const AI_ANSWERS = false;

/** The views of the inbox, in the order of the tabs. "Waiting" opens first. */
export const VIEWS = ["waiting", "mine", "ai", "all"] as const;
export type InboxViewName = (typeof VIEWS)[number];
export const DEFAULT_VIEW: InboxViewName = "waiting";
/** The URL parameter of the view, so a conversation opens in the view the person came from. */
export const VIEW_PARAM = "view";

export function viewOf(value: string | string[] | undefined | null): InboxViewName {
  return typeof value === "string" && (VIEWS as readonly string[]).includes(value) ? (value as InboxViewName) : DEFAULT_VIEW;
}

/**
 * The filter and order of a view. "Waiting" shows the longest waiting first; "Mine" the open conversations of this
 * member; "With AI" those that AI answers. The others show the newest first.
 */
export function viewQuery(view: InboxViewName, memberId: string): { filter: ConversationFilter | null; sort: ListSort } {
  switch (view) {
    case "waiting":
      return { filter: { status: ["HUMAN_QUEUED"] }, sort: "OLDEST_FIRST" };
    case "mine":
      return { filter: { assigneeId: memberId, status: ["HUMAN_ACTIVE", "WAITING_CUSTOMER"] }, sort: "NEWEST_FIRST" };
    case "ai":
      return { filter: { status: ["RECEIVED", "AI_ACTIVE"] }, sort: "NEWEST_FIRST" };
    case "all":
      return { filter: null, sort: "NEWEST_FIRST" };
  }
}

export const inboxHref = (slug: string, view: InboxViewName = DEFAULT_VIEW) => `/t/${encodeURIComponent(slug)}/inbox${view === DEFAULT_VIEW ? "" : `?${VIEW_PARAM}=${view}`}`;

export const conversationHref = (slug: string, id: string, view: InboxViewName = DEFAULT_VIEW) =>
  `/t/${encodeURIComponent(slug)}/inbox/${encodeURIComponent(id)}${view === DEFAULT_VIEW ? "" : `?${VIEW_PARAM}=${view}`}`;

/** The name of the person in a conversation: the customer, the visitor's name, a phone or email, or "Visitor". */
export function personOf(row: Pick<InboxRow, "customer" | "visitorName" | "visitorPhone" | "visitorEmail">, fallback: string): string {
  return row.customer?.displayName ?? row.visitorName ?? (row.visitorPhone && formatPhone(row.visitorPhone)) ?? row.visitorEmail ?? fallback;
}

/** Who may write into a conversation now, as the server decides it (PILOT-B1). */
export type ReplyState =
  /** This member is the assignee: the field is open. */
  | { kind: "mine" }
  /** AI answers: writing first asks to take over. */
  | { kind: "ai" }
  /** It waits for a person, or for the customer after a person: taking it opens the field. */
  | { kind: "free" }
  /** A colleague has it: the field is closed, with "Take over from …". */
  | { kind: "colleague"; name: string }
  /** Resolved or closed: no answer, until the customer writes again. */
  | { kind: "closed" };

export function replyState(row: Pick<InboxRow, "status" | "assignee">, memberId: string): ReplyState {
  if (row.status === "RESOLVED" || row.status === "CLOSED") return { kind: "closed" };
  if (row.status === "AI_ACTIVE" || row.status === "RECEIVED") return { kind: "ai" };
  if (row.status === "HUMAN_ACTIVE" && row.assignee) return row.assignee.id === memberId ? { kind: "mine" } : { kind: "colleague", name: firstName(row.assignee.name) };
  return { kind: "free" };
}

/** The first name of a member, as the chat shows it to the visitor. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

/**
 * Why "Return to AI" is closed, or null when it may be tried. AI answers only in the chat, and no AI answers before
 * PILOT-B3; the server checks it again with ai_off.
 */
export function returnToAiBlock(row: Pick<InboxRow, "channel">, aiAvailable: boolean): "channel" | "off" | null {
  if (row.channel.kind !== "WEB") return "channel";
  return aiAvailable ? null : "off";
}

/** Keys of the inbox (docs/ui/screens.md): J opens the next conversation, T takes this one, R resolves it. */
export const INBOX_KEYS = { next: "j", take: "t", resolve: "r" } as const;

/**
 * Should a key of the inbox act? Not while the person types into a field, and not while a dialog is open, such as the
 * question before spam: there a key belongs to the dialog.
 */
export function inboxKeyActs(event: KeyboardEvent): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  const target = event.target;
  if (target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return false;
  return document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]') === null;
}

/** Does a view show this row? The same filter as viewQuery, checked in the browser for a live change (#164). */
export function inView(row: Pick<InboxRow, "status" | "assignee">, view: InboxViewName, memberId: string): boolean {
  const { filter } = viewQuery(view, memberId);
  if (!filter) return true;
  if (filter.status && !filter.status.includes(row.status)) return false;
  return !filter.assigneeId || row.assignee?.id === filter.assigneeId;
}

/**
 * What a live change of a conversation does to the list (#164). A row it has is replaced in its place, but only by a
 * newer version: pushes can arrive out of order. A row it lacks is added when the view shows it. The list is not loaded
 * again, so rows of Load more stay. `countChanged` says the number of waiting conversations may have changed.
 */
export function liveListChange(rows: readonly InboxRow[], incoming: InboxRow, view: InboxViewName, memberId: string): { kind: "upsert" | "ignore"; countChanged: boolean } {
  const known = rows.find((row) => row.id === incoming.id);
  if (known && known.version >= incoming.version) return { kind: "ignore", countChanged: false };
  const countChanged = !known || known.status !== incoming.status;
  return { kind: known || inView(incoming, view, memberId) ? "upsert" : "ignore", countChanged };
}

/** The newer of two versions of a conversation, such as the one of the page and one pushed live. */
export function newerRow<Row extends Pick<InboxRow, "version">>(current: Row, other: Row | null | undefined): Row {
  return other && other.version > current.version ? other : current;
}

/**
 * The actions a member has on a conversation now, from the events the server allows (#164). Taking is not offered for
 * what the member has already, although the workflow lets an assignee accept again.
 */
export function conversationActions(row: Pick<InboxRow, "allowedEvents" | "status" | "assignee">, memberId: string) {
  const allows = (event: string) => row.allowedEvents.includes(event);
  const mine = replyState(row, memberId).kind === "mine";
  return { take: allows("staff_accepted") && !mine, resolve: allows("staff_resolved"), returnToAi: mine && allows("returned_to_ai"), spam: allows("marked_spam") };
}

/** The kind of lead source of each channel (#164). Channels without a source of their own leave the suggestion as it is. */
const SOURCE_OF_CHANNEL: Partial<Record<ChannelKind, string>> = { WEB: "chat", PHONE: "phone", SMS: "phone", WHATSAPP: "phone", EMAIL: "email" };

export function leadSourceKind(channel: ChannelKind): string | null {
  return SOURCE_OF_CHANNEL[channel] ?? null;
}

/** Statuses of a visit that still lies ahead: held, scheduled, or on the way. */
const PLANNED_VISITS = new Set(["HELD", "SCHEDULED", "EN_ROUTE"]);

/** The earliest planned visit that starts after `now`, of all the orders (#164). */
export function nextVisitOf<Visit extends { status: string; startsAt: string }>(orders: readonly { appointments: readonly Visit[] }[], now: number): Visit | undefined {
  return orders
    .flatMap((order) => order.appointments)
    .filter((visit) => PLANNED_VISITS.has(visit.status) && Date.parse(visit.startsAt) >= now)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
}

/** Reasons after which the conversation is shown again as it is now: someone else changed it. */
const RELOAD_REASONS = new Set(["taken_by_other", "version_old"]);

/**
 * What a failed change of the inbox shows (#164): sign-in for an ended session, else the text of describeFailure with the
 * details of its reason, and whether to load the conversation again.
 */
export function inboxFailure(outcome: Exclude<Outcome<unknown>, { kind: "ok" }>): { kind: "signIn" } | { kind: "message"; text: string; reload: boolean } {
  const failure = describeFailure(outcome);
  if (failure.kind === "signIn") return failure;
  const reason = outcome.kind === "refused" ? outcome.errors[0]?.reason : null;
  const reload = (reason != null && RELOAD_REASONS.has(reason)) || (failure.kind === "message" && Boolean(failure.reload || failure.notFound));
  if (failure.kind === "message") return { kind: "message", text: failure.text, reload };
  if (failure.kind === "conflict") return { kind: "message", text: t("errors.version_old"), reload: true };
  const [first] = failure.errors;
  return { kind: "message", text: first?.text ?? reasonText(reason, t("errors.internal")), reload };
}
