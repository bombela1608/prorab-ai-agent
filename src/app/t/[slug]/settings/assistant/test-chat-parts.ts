import { formatMoney, formatMoment } from "@/ui/format";
import { t, type MessageKey } from "@/ui/messages";

// The data of the test chat of /settings/assistant (PILOT-F3.6, #410), as aiAgentTry answers it (AiTry and
// AiTryProposal in docs/api/graphql/staff/02-pilot.graphql). The page sends the whole chat with every question.

export interface TryMessage {
  fromCustomer: boolean;
  body: string;
}

export type TryContactField = "NAME" | "PHONE";

/** The booking card that the customer would see. The test chat shows it without the button. */
export interface TryProposal {
  services: string[];
  startsAt: string;
  timeZone: string | null;
  address: string | null;
  price: { amount: string; currency: string };
  missing: TryContactField[];
}

export interface TryAnswer {
  body: string;
  handoffReason: string | null;
  citations: { documentTitle: string }[];
  proposal: TryProposal | null;
}

export type TryResult = { ok: true; answer: TryAnswer } | { ok: false };

/** Sends the chat so far, with the settings of the form, and gets the answer of AI. */
export type TrySend = (messages: TryMessage[]) => Promise<TryResult>;

export interface TryEntry {
  id: string;
  fromCustomer: boolean;
  body: string;
  answer: TryAnswer | null;
}

/** The chat as aiAgentTry takes it: every message in order, the last one the new question. */
export function tryMessagesOf(entries: TryEntry[], question: string): TryMessage[] {
  return [...entries.map(({ fromCustomer, body }) => ({ fromCustomer, body })), { fromCustomer: true, body: question.trim() }];
}

/** The lines of the card: service, time, address when there is one, and price. */
export function cardLines(proposal: TryProposal, timeZone: string, now: number = Date.now()): { label: string; value: string }[] {
  const lines = [
    { label: t("assistant.try.service"), value: proposal.services.join(", ") },
    { label: t("assistant.try.time"), value: formatMoment(proposal.startsAt, proposal.timeZone ?? timeZone, "en-US", now) },
  ];
  if (proposal.address) lines.push({ label: t("assistant.try.address"), value: proposal.address });
  lines.push({ label: t("assistant.try.price"), value: formatMoney(proposal.price.amount, proposal.price.currency) });
  return lines;
}

/** "name and phone": what AI would still ask the customer for. Null when nothing is missing. */
export function asksText(missing: TryContactField[]): string | null {
  if (missing.length === 0) return null;
  const words = missing.map((field) => t(`assistant.try.fields.${field}` as MessageKey));
  return t("assistant.try.asks", { items: new Intl.ListFormat("en-US", { type: "conjunction" }).format(words) });
}
