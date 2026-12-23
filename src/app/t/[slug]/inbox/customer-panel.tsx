"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useClient } from "urql";
import {
  CustomerSaveDocument,
  InboxCustomersDocument,
  InboxLinkCustomerDocument,
  type InboxConversationQuery,
  type InboxCustomerQuery,
  type InboxCustomersQuery,
} from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { goToSignIn, newKey, useRunChange } from "@/ui/data/client";
import type { Outcome } from "@/ui/data/outcome";
import { contactText, formatMoment, formatMoney } from "@/ui/format";
import { t, type MessageKey } from "@/ui/messages";
import { useToast } from "@/ui/toast";
import { customerHref } from "../customers/customer-paths";
import { leadHref, leadsHref } from "../leads/lead-shared";
import { NEW_LEAD_FILL, NEW_LEAD_PARAM } from "../leads/new-lead-button";
import { newOrderHref, orderHref } from "../orders/order-paths";
import { conversationHref, inboxFailure, leadSourceKind, nextVisitOf, personOf, type InboxViewName } from "./inbox-shared";

// The customer beside a conversation (PILOT-F2): their next visit, balance, orders, the lead of the conversation and
// their other conversations; or, for a visitor, linking to a customer or making one from the visitor.

type Conversation = NonNullable<InboxConversationQuery["conversation"]>;
/** The reason of customerSave when a phone or email belongs to a customer already; the refusal carries that customer. */
const CUSTOMER_KNOWN = "customer_known";

export interface CustomerPanelProps {
  slug: string;
  view: InboxViewName;
  timeZone: string;
  /** The moment of the page, for the next visit: the same on server and browser. */
  now: number;
  conversation: Conversation;
  customer: InboxCustomerQuery | null;
  canReply: boolean;
  canOrder: boolean;
  canLead: boolean;
  canCustomer: boolean;
}

function Row({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="py-2">
      <dt className="text-sm text-text-muted">{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function CustomerPanel({ slug, view, timeZone, now, conversation, customer, canReply, canOrder, canLead, canCustomer }: CustomerPanelProps) {
  const newOrder = newOrderHref(slug, { customer: customer?.customer?.id });
  const nextVisit = customer ? nextVisitOf(customer.upcoming.nodes, now) : undefined;
  const others = customer?.conversations.nodes.filter((other) => other.id !== conversation.id) ?? [];
  const summary = conversation.summary ?? conversation.intent;
  const lead = new URLSearchParams({ [NEW_LEAD_PARAM]: "1" });
  // The source of the channel the conversation came by, such as Website chat or Phone for an SMS (#164).
  const sourceKind = leadSourceKind(conversation.channel.kind);
  if (sourceKind) lead.set(NEW_LEAD_FILL.sourceKind, sourceKind);
  const name = customer?.customer?.displayName ?? conversation.visitorName;
  if (name) lead.set(NEW_LEAD_FILL.name, name);
  if (conversation.visitorPhone) lead.set(NEW_LEAD_FILL.phone, conversation.visitorPhone);
  if (conversation.visitorEmail) lead.set(NEW_LEAD_FILL.email, conversation.visitorEmail);
  if (summary) lead.set(NEW_LEAD_FILL.need, summary);
  // The lead belongs to the known customer of the conversation.
  if (customer?.customer?.id) lead.set(NEW_LEAD_FILL.customerId, customer.customer.id);
  // ... and to the conversation, which then links to it instead of offering "New lead" again (#164).
  lead.set(NEW_LEAD_FILL.conversationId, conversation.id);

  return (
    <aside aria-labelledby="customer-title" className="space-y-4 rounded-card border border-border bg-surface p-4">
      <h2 id="customer-title" className="text-lg font-semibold">
        {t("inbox.customer")}
      </h2>
      {customer?.customer ? (
        <dl className="divide-y divide-border">
          <Row term={t("inbox.customerName")}>
            <Link className="font-medium text-brand underline" href={customerHref(slug, customer.customer.id)}>
              {customer.customer.displayName}
            </Link>
            {customer.customer.contacts.map((contact) => (
              <p key={contact.id} className="text-sm text-text-muted">
                {contactText(contact)}
              </p>
            ))}
          </Row>
          <Row term={t("inbox.nextVisit")}>{nextVisit ? formatMoment(nextVisit.startsAt, timeZone) : t("inbox.noVisit")}</Row>
          <Row term={t("inbox.balance")}>{formatMoney(customer.customer.balance.amount, customer.customer.balance.currency)}</Row>
          {customer.orders.nodes.length > 0 && (
            <Row term={t("inbox.orders")}>
              <ul>
                {customer.orders.nodes.map((order) => (
                  <li key={order.id}>
                    <Link className="text-brand underline" href={orderHref(slug, order.id)}>
                      {order.number}
                    </Link>{" "}
                    <span className="text-sm text-text-muted">{t(`status.salesOrder.${order.status}` as MessageKey)}</span>
                  </li>
                ))}
              </ul>
            </Row>
          )}
          {others.length > 0 && (
            <Row term={t("inbox.otherConversations")}>
              <ul>
                {others.map((other) => (
                  <li key={other.id}>
                    <Link className="text-brand underline" href={conversationHref(slug, other.id, view)}>
                      {formatMoment(other.lastMessageAt, timeZone)}
                    </Link>{" "}
                    <span className="text-sm text-text-muted">{t(`inbox.channel.${other.channel.kind}` as MessageKey)}</span>
                  </li>
                ))}
              </ul>
            </Row>
          )}
        </dl>
      ) : (
        <>
          <p className="text-text-muted">{t("inbox.noCustomer")}</p>
          {canReply && canCustomer && <LinkCustomer key={conversation.id} conversation={conversation} />}
        </>
      )}
      {conversation.lead && (
        <dl>
          <Row term={t("inbox.lead")}>
            <Link className="text-brand underline" href={leadHref(slug, conversation.lead.id)}>
              {conversation.lead.need ?? t("inbox.lead")}
            </Link>
          </Row>
        </dl>
      )}
      <dl>
        <Row term={t("inbox.summary")}>{summary ?? <span className="text-text-muted">{t("inbox.noSummary")}</span>}</Row>
      </dl>
      <div className="flex flex-wrap gap-2">
        {canOrder && newOrder && (
          <Link className="inline-flex min-h-control-touch lg:min-h-control items-center rounded-control border border-border px-3 font-medium hover:bg-surface-muted" href={newOrder}>
            {t("inbox.newOrder")}
          </Link>
        )}
        {canLead && !conversation.lead && (
          <Link className="inline-flex min-h-control-touch lg:min-h-control items-center rounded-control border border-border px-3 font-medium hover:bg-surface-muted" href={`${leadsHref(slug)}?${lead}`}>
            {t("inbox.newLead")}
          </Link>
        )}
      </div>
    </aside>
  );
}

type Found = InboxCustomersQuery["customers"]["nodes"][number];

/** Links the visitor to a customer that exists, or makes one from the visitor's name, phone and email. */
function LinkCustomer({ conversation }: { conversation: Conversation }) {
  const client = useClient();
  const run = useRunChange();
  const toast = useToast();
  const router = useRouter();
  const [search, setSearch] = useState(conversation.visitorName ?? conversation.visitorPhone ?? conversation.visitorEmail ?? "");
  const [found, setFound] = useState<Found[] | null>(null);
  const [pending, setPending] = useState(false);

  // An ended session opens sign-in; a refusal says its reason with details, as everywhere (#164).
  const fail = (outcome: Exclude<Outcome<unknown>, { kind: "ok" }>) => {
    const failure = inboxFailure(outcome);
    if (failure.kind === "signIn") return goToSignIn();
    toast({ tone: "danger", message: failure.text });
    if (failure.reload) router.refresh();
  };

  const link = async (customerId: string) => {
    setPending(true);
    const outcome = await run(InboxLinkCustomerDocument, { id: conversation.id, customerId, version: conversation.version }, "conversationLinkCustomer", newKey());
    setPending(false);
    if (outcome.kind !== "ok") return fail(outcome);
    toast({ tone: "success", message: t("inbox.saved") });
    router.refresh();
  };

  const create = async () => {
    const contacts = [
      ...(conversation.visitorPhone ? [{ kind: "PHONE" as const, value: conversation.visitorPhone, isPrimary: true }] : []),
      ...(conversation.visitorEmail ? [{ kind: "EMAIL" as const, value: conversation.visitorEmail, isPrimary: !conversation.visitorPhone }] : []),
    ];
    setPending(true);
    const outcome = await run(
      CustomerSaveDocument,
      { id: null, version: null, input: { kind: "PERSON", displayName: personOf(conversation, t("inbox.visitor")), contacts } },
      "customerSave",
      newKey(),
    );
    setPending(false);
    // The phone or email belongs to a customer already: the visitor is that customer.
    const known = outcome.kind === "refused" && outcome.errors[0].reason === CUSTOMER_KNOWN ? (outcome.current as { id?: string } | null)?.id : undefined;
    if (known) return link(known);
    if (outcome.kind !== "ok") return fail(outcome);
    await link((outcome.value as { id: string }).id);
  };

  return (
    <div className="space-y-2">
      <form
        className="flex gap-2"
        onSubmit={async (event) => {
          event.preventDefault();
          const result = await client.query(InboxCustomersDocument, { search: search.trim() || null }, { requestPolicy: "network-only" }).toPromise();
          setFound(result.data?.customers.nodes ?? []);
        }}
      >
        <label className="sr-only" htmlFor="inbox-customer-search">
          {t("inbox.searchCustomer")}
        </label>
        <input
          id="inbox-customer-search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t("inbox.searchCustomer")}
          className="min-h-control-touch lg:min-h-control w-full min-w-0 flex-1 rounded-control border border-border-input bg-surface px-3"
        />
        <Button type="submit">{t("inbox.searchCustomer")}</Button>
      </form>
      {found && (
        <ul className="space-y-1">
          {found.map((candidate) => (
            <li key={candidate.id} className="flex items-center justify-between gap-2">
              <span>
                {candidate.displayName} <span className="text-sm text-text-muted">{candidate.contacts.map(contactText).join(", ")}</span>
              </span>
              <Button onClick={() => void link(candidate.id)} pending={pending}>
                {t("inbox.link")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button onClick={() => void create()} pending={pending}>
        {t("inbox.newCustomer")}
      </Button>
    </div>
  );
}
