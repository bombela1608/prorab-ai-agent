"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { useQuery } from "urql";
import { KnownCustomerDocument, LeadReopenDocument, LeadSaveDocument, type LeadPageQuery, type RecordTasksQuery } from "@/generated/graphql/staff";
import { DetailsPanel } from "@/ui/details-panel";
import { ActionButton } from "@/ui/action-button";
import { Callout } from "@/ui/callout";
import { useRunChange } from "@/ui/data/client";
import { useCan, useReadOnly, useShell } from "@/ui/data/shell";
import { Form, type Attempt } from "@/ui/form";
import { formatAge, formatMoment, formatPhone } from "@/ui/format";
import { hasPage } from "@/ui/menu";
import { hasMessage, t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { StatusBadge } from "@/ui/status-badge";
import { useToast } from "@/ui/toast";
import { cn } from "@/ui/cn";
import { RECORD_SECTION, RECORD_SECTION_TITLE } from "@/ui/record-section";
import { NotesPanel } from "../../notes/notes-panel";
import { RecordTasks } from "../../tasks/record-tasks";
import { newOrderHref } from "../../orders/order-paths";
import { newQuoteHref } from "../../quotes/quote-paths";
import { QUOTABLE_LEAD_STATUSES } from "@/modules/quotes/rules";
import { DisqualifyDialog, LoseDialog } from "../lead-dialogs";
import { LeadFields, leadSchema, leadValues, leadValuesInput, type LeadValues } from "../lead-form";
import { leadInput, leadsHref, type LeadCard } from "../lead-shared";

type Lead = NonNullable<LeadPageQuery["lead"]>;

/** The customer that the phone or email of a lead belongs to, when the lead has none yet. */
/** The statuses of a lead that a quote can start from, as the server takes them. */
const QUOTABLE = QUOTABLE_LEAD_STATUSES.map((status) => status.toUpperCase());

function useKnownCustomer(lead: Lead) {
  const canRead = useCan("customer.read");
  const search = lead.customer ? null : (lead.contactPhone ?? lead.contactEmail);
  const [{ data }] = useQuery({
    query: KnownCustomerDocument,
    variables: { search: search ?? "" },
    pause: !search || !canRead,
  });
  return search ? (data?.customers.nodes[0] ?? null) : null;
}

/** The text of a history entry, such as "Contacted" or "Created". */
function historyTitle(event: string): string {
  const key = `leads.event.${event}`;
  return hasMessage(key) ? t(key) : event;
}

export function LeadView({
  slug,
  title,
  data,
  tasks,
  now,
  startTask = false,
}: {
  slug: string;
  title: string;
  data: LeadPageQuery;
  tasks: RecordTasksQuery["tasks"] | null;
  now: number;
  /** Open the form of a new task at once (PILOT-F7.D18). */
  startTask?: boolean;
}) {
  const lead = data.lead!;
  const router = useRouter();
  const run = useRunChange();
  const toast = useToast();
  const shell = useShell();
  const readOnly = useReadOnly();
  const canManage = useCan("lead.manage") && !readOnly;
  const [dialog, setDialog] = useState<"lose" | "disqualify" | null>(null);
  const known = useKnownCustomer(lead);
  const can = (permission: string) => shell.permissions.includes(permission);
  const ordersBuilt = hasPage(slug, "/orders", can);
  const customersBuilt = hasPage(slug, "/customers", can);
  const base = `/t/${encodeURIComponent(slug)}`;
  const events = new Set(lead.allowedEvents);
  const reload = useCallback(() => router.refresh(), [router]);
  const card = lead as unknown as LeadCard;

  const defaults = useMemo(() => leadValues(card, data.leadSources), [card, data.leadSources]);
  const save = useCallback(
    (values: LeadValues, attempt: Attempt) =>
      run(
        LeadSaveDocument,
        {
          id: lead.id,
          version: attempt.version,
          input: leadValuesInput(values, data.tenant.currency),
        },
        "leadSave",
        attempt.key,
      ),
    [run, lead.id, data.tenant.currency],
  );

  const since = data.history.nodes[0]?.occurredAt ?? lead.createdAt;
  const more = canManage
    ? [
        ...(events.has("lead_lost") ? [{ label: t("leads.lose"), onSelect: () => setDialog("lose") }] : []),
        ...(events.has("disqualified")
          ? [
              {
                label: t("leads.disqualify.action"),
                onSelect: () => setDialog("disqualify"),
              },
            ]
          : []),
      ]
    : [];
  const createOrderLink = can("order.manage") && lead.status !== "WON" && lead.status !== "LOST" && lead.status !== "DISQUALIFIED" ? newOrderHref(slug, { lead: lead.id }) : null;
  const createOrder =
    createOrderLink ? (
      <Link
        href={createOrderLink}
        className="inline-flex min-h-control-touch lg:min-h-control items-center rounded-pill bg-brand px-4 font-semibold text-on-brand"
      >
        {t("leads.createOrder")}
      </Link>
    ) : null;

  // A quote starts from a lead of a customer (PILOT-F4); sending it moves the lead to "Quoted". A lead without a customer
  // is linked to one first, so the quote has someone to go to.
  const newQuote =
    can("quote.manage") && !readOnly && hasPage(slug, "/quotes", can) && lead.customer && QUOTABLE.includes(lead.status) ? (
      <Link
        href={newQuoteHref(slug, lead.customer.id, lead.id)}
        className="inline-flex min-h-control items-center rounded-control border border-border-input bg-surface px-4 font-medium text-text hover:bg-surface-muted"
      >
        {t("leads.newQuote")}
      </Link>
    ) : null;

  return (
    <>
      <p className="mb-2 text-sm">
        <Link href={leadsHref(slug)} className="text-brand underline">
          {t("leads.backToBoard")}
        </Link>
      </p>
      <PageHeader title={title} status={<StatusBadge machine="lead" state={lead.status} label={lead.stage.name} />} actions={
          createOrder || newQuote ? (
            <div className="flex flex-wrap gap-2">
              {newQuote}
              {createOrder}
            </div>
          ) : null
        }
        more={more}
      />
      {lead.status === "LOST" && (
        <Callout
          tone="warning"
          className="mb-4"
          action={
            canManage && events.has("reopened") ? (
              <ActionButton
                run={(key) => run(LeadReopenDocument, { id: lead.id, version: lead.version }, "leadReopen", key)}
                successMessage={t("leads.reopened", { name: title })}
                onDone={reload}
                onReload={reload}
              >
                {t("leads.reopen")}
              </ActionButton>
            ) : undefined
          }
        >
          {t("leads.lostBecause", { reason: lead.lostReason ?? "—" })}
        </Callout>
      )}
      {lead.status === "DISQUALIFIED" && (
        <Callout tone="info" className="mb-4">
          {t("leads.notARequest")}
        </Callout>
      )}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-8">
          <section aria-labelledby="lead-data" className={cn(RECORD_SECTION, "flex flex-col gap-4")}>
            <h2 id="lead-data" className="text-lg font-bold tracking-heading text-text">
              {t("leads.data")}
            </h2>
            {known && (
              <Callout
                tone="info"
                action={
                  canManage ? (
                    <ActionButton
                      run={(key) =>
                        run(
                          LeadSaveDocument,
                          {
                            id: lead.id,
                            version: lead.version,
                            input: leadInput(card, { customerId: known.id }),
                          },
                          "leadSave",
                          key,
                        )
                      }
                      successMessage={t("leads.customerLinked", {
                        name: known.displayName,
                      })}
                      onDone={reload}
                      onReload={reload}
                    >
                      {t("leads.linkCustomer")}
                    </ActionButton>
                  ) : undefined
                }
              >
                {t(lead.contactPhone ? "leads.phoneKnown" : "leads.emailKnown", { name: known.displayName })}
              </Callout>
            )}
            {canManage ? (
              <Form
                id={`lead-${lead.id}`}
                schema={leadSchema}
                defaultValues={defaults}
                version={lead.version}
                submit={save}
                toValues={(current) => leadValues(current as LeadCard, data.leadSources)}
                onSaved={() => {
                  toast({
                    tone: "success",
                    message: t("leads.saved", { name: title }),
                  });
                  reload();
                }}
                onReload={reload}
                listHref={leadsHref(slug)}
              >
                <LeadFields sources={data.leadSources} currency={data.tenant.currency} currentSourceId={lead.source.id} />
              </Form>
            ) : (
              <dl className="grid gap-2 sm:grid-cols-[10rem_1fr]">
                {[
                  [t("leads.phone"), lead.contactPhone && formatPhone(lead.contactPhone)],
                  [t("leads.email"), lead.contactEmail],
                  [t("leads.source"), lead.source.name],
                  [t("leads.need"), lead.need],
                ].map(([label, value]) => (
                  <div key={label} className="contents">
                    <dt className="text-text-muted">{label}</dt>
                    <dd>{value ?? "—"}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
          <section aria-labelledby="lead-notes" className={cn(RECORD_SECTION, "flex flex-col gap-3")}>
            <h2 id="lead-notes" className="text-lg font-bold tracking-heading text-text">
              {t("notes.title")}
            </h2>
            <NotesPanel subject={{ type: "LEAD", id: lead.id }} notes={data.notes.nodes} timeZone={data.tenant.timeZone} onAdded={reload} />
          </section>
          {tasks && (
            <section aria-labelledby="lead-tasks" className="flex flex-col gap-3">
              <h2 id="lead-tasks" className="text-lg font-bold tracking-heading text-text">
                {t("tasks.title")}
              </h2>
              <RecordTasks slug={slug} subject={{ type: "LEAD", id: lead.id }} initial={tasks} zone={data.tenant.timeZone} now={now} startNew={startTask} />
            </section>
          )}
        </div>
        <DetailsPanel>
          <section aria-labelledby="lead-stage" className={RECORD_SECTION}>
            <h2 id="lead-stage" className={RECORD_SECTION_TITLE}>
              {t("leads.stage")}
            </h2>
            <p>
              {t("leads.stageSince", {
                stage: lead.stage.name,
                age: formatAge(since, now),
              })}
            </p>
          </section>
          {(lead.customer || lead.order) && (
            <section aria-labelledby="lead-links" className={cn(RECORD_SECTION, "flex flex-col gap-1")}>
              <h2 id="lead-links" className={RECORD_SECTION_TITLE}>
                {t("leads.linked")}
              </h2>
              {lead.customer && (
                <p>
                  {t("leads.customer")}:{" "}
                  {customersBuilt ? (
                    <Link href={`${base}/customers/${encodeURIComponent(lead.customer.id)}`} className="text-brand underline">
                      {lead.customer.displayName}
                    </Link>
                  ) : (
                    lead.customer.displayName
                  )}
                </p>
              )}
              {lead.order && (
                <p>
                  {t("leads.order")}:{" "}
                  {ordersBuilt ? (
                    <Link href={`${base}/orders/${encodeURIComponent(lead.order.id)}`} className="text-brand underline">
                      {t("leads.orderNumber", { number: lead.order.number })}
                    </Link>
                  ) : (
                    t("leads.orderNumber", { number: lead.order.number })
                  )}
                </p>
              )}
            </section>
          )}
          <section aria-labelledby="lead-history" className={RECORD_SECTION}>
            <h2 id="lead-history" className={RECORD_SECTION_TITLE}>
              {t("leads.history")}
            </h2>
            <ol className="flex flex-col gap-3">
              {data.history.nodes.map((entry) => (
                <li key={entry.id}>
                  <p className="font-medium">{historyTitle(entry.event)}</p>
                  {entry.reason && <p className="text-sm">{entry.reason}</p>}
                  <p className="text-sm text-text-muted">
                    {entry.actor.name} · {formatMoment(entry.occurredAt, data.tenant.timeZone)}
                  </p>
                </li>
              ))}
            </ol>
          </section>
        </DetailsPanel>
      </div>
      {dialog === "lose" && (
        <LoseDialog
          lead={card}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            toast({
              tone: "success",
              message: t("leads.lost", { name: title }),
            });
            reload();
          }}
        />
      )}
      {dialog === "disqualify" && (
        <DisqualifyDialog
          lead={card}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            toast({
              tone: "success",
              message: t("leads.disqualified", { name: title }),
            });
            reload();
          }}
        />
      )}
    </>
  );
}
