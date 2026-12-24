// The booking card of the chat (PILOT-B3.6): a message of the kind `proposal` whose `data` holds what the card shows.
// AI makes it with `propose_booking`; the button of the card books exactly what it shows, through `bookOnline`.

/** The kinds of messages that carry a card, as docs/data-model/11-conversations-and-ai.md#message names them. */
export const PROPOSAL_KIND = "proposal";
export const BOOKING_KIND = "booking";

/** Fields that the confirmation must contain, unless the conversation knows them already. */
export type ContactField = "name" | "phone";

/** What a card shows and books, as `message.data` stores it. */
export interface ProposalCard {
  action: "book";
  /** `open` until it is booked or replaced by a newer card; an open card whose hold or start is over reads as expired. */
  state: "open" | "booked" | "expired";
  services: string[];
  catalogItemIds: string[];
  startsAt: string;
  endsAt: string;
  timeZone: string;
  /** The address as the card shows it, and its parts as a customer address stores them. Null for a visit at the location. */
  address: string | null;
  addressParts: Record<string, string | null> | null;
  /** In minor units, as a string. */
  price: { amount: string; currency: string };
  kind: "ON_SITE" | "ON_PREMISES";
  locationId: string;
  employeeId: string;
  /** The held visit; null when the company held 5 times already, and the time is checked again at the confirmation. */
  appointmentId: string | null;
  holdExpiresAt: string | null;
  orderId?: string;
  orderNumber?: string;
  /** The message of the booking, so a second press answers with it. */
  bookingMessageId?: string;
}

/** The state that the visitor reads: a hold or a start that is over makes an open card expired. */
export function cardState(card: ProposalCard, now: Date): ProposalCard["state"] {
  if (card.state !== "open") return card.state;
  const over = (instant: string | null) => instant !== null && Date.parse(instant) <= now.getTime();
  return over(card.holdExpiresAt) || over(card.startsAt) ? "expired" : "open";
}

/** The fields the confirmation must still give. */
export function missingOf(contact: { visitorName: string | null; visitorPhone: string | null }): ContactField[] {
  return [...(contact.visitorName ? [] : ["name" as const]), ...(contact.visitorPhone ? [] : ["phone" as const])];
}

/** The address of a card in one line, as the visitor reads it. */
export function addressLine(parts: Record<string, string | null | undefined>): string {
  return [parts.line1, parts.line2, parts.city, [parts.region, parts.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
}

/** The card as the chat widget reads it (WidgetProposal in docs/api/openapi.yaml). */
export function widgetProposal(id: string, card: ProposalCard, missing: ContactField[], now: Date) {
  const state = cardState(card, now);
  return {
    id,
    action: card.action,
    state,
    services: card.services,
    starts_at: card.startsAt,
    time_zone: card.timeZone,
    ...(card.address ? { address: card.address } : {}),
    price: card.price,
    ...(card.holdExpiresAt && state === "open" ? { hold_expires_at: card.holdExpiresAt } : {}),
    ...(card.orderNumber ? { order_number: card.orderNumber } : {}),
    missing: state === "open" ? missing : [],
  };
}
