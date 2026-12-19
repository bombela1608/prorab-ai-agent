import type { ConversationFilter, InboxRowFragment, ListSort } from "@/generated/graphql/staff";
import { formatPhone } from "@/ui/format";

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
