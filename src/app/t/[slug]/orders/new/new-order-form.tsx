"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useClient, useQuery } from "urql";
import { AppointmentHoldDocument, CustomerChoicesDocument, OrderConfirmDocument, OrderCreateDocument, OrderPricingDocument, type NewOrderLeadQuery, type NewOrderSettingQuery } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { newKey, useRunChange } from "@/ui/data/client";
import { useCan, useReadOnlyReason, useShell } from "@/ui/data/shell";
import { EntityPicker, type EntityOption } from "@/ui/entity-picker";
import { grossOf } from "@/modules/catalog/pricing";
import { formatAddress, formatMoment, formatMoney, parseMoney } from "@/ui/format";
import { LineItemsEditor, type LineDraft } from "@/ui/line-items-editor";
import { t } from "@/ui/messages";
import { useToast } from "@/ui/toast";
import { CustomerDrawer, type CustomerPrefill } from "../../customers/customer-form";
import { suggestedMinutes } from "../order-actions";
import { orderHref } from "../order-paths";
import { failureText, SlotPicker, useMinutesLeft, type Hold } from "../slot-picker";

/** The total follows a change after this pause, in ms. */
const PRICING_DELAY_MS = 300;
/** Longest name of a job, as ORDER_NAME_MAX of src/modules/orders/commands.ts, which holds server code a page must not load. */
const ORDER_NAME_MAX = 200;
const QUANTITY = /^\d+(\.\d{1,4})?$/;

interface PickedCustomer extends EntityOption {
  addresses: { id: string; label: string | null; address: { line1: string; line2: string | null; city: string } }[];
}

type CustomerShape = NonNullable<NonNullable<NewOrderLeadQuery["lead"]>["customer"]>;

function picked(customer: CustomerShape): PickedCustomer {
  const primary = customer.contacts.find((contact) => contact.isPrimary)?.value ?? null;
  return { id: customer.id, label: customer.displayName, detail: primary, addresses: customer.addresses };
}

/** A value that follows another after a pause. */
function useDebounced<Value>(value: Value, delay: number): Value {
  const [current, setCurrent] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setCurrent(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return current;
}

/** A line as the API takes it, or null while it is not complete. */
function lineInput(line: LineDraft, currency: string) {
  if (!line.itemId || !QUANTITY.test(line.quantity.trim()) || Number(line.quantity) <= 0) return null;
  const unit = line.unitPrice.trim() ? parseMoney(line.unitPrice) : null;
  const discount = line.discount.trim() ? parseMoney(line.discount) : null;
  if ((line.unitPrice.trim() && unit === null) || (line.discount.trim() && discount === null)) return null;
  return {
    catalogItemId: line.itemId,
    quantity: line.quantity.trim(),
    ...(unit !== null ? { unitPrice: { amount: unit, currency } } : {}),
    ...(discount !== null ? { discount: { amount: discount, currency } } : {}),
  };
}

/** The steps of saving that are done, so a retry goes on from the step that failed. */
interface Progress {
  order: { id: string; number: string; version: number; expiresAt: string | null } | null;
  holdAttached: boolean;
  keys: { create: string; hold: string; confirm: string };
}

const freshProgress = (): Progress => ({ order: null, holdAttached: false, keys: { create: newKey(), hold: newKey(), confirm: newKey() } });

/**
 * A new order on one page: customer, address, location, services and time. The total follows from `pricing`.
 * Saving calls `orderCreate`, `appointmentHold` with the order and `orderConfirm`, in this order. If a later call fails,
 * the order stays requested, and trying again goes on from that step: it never creates a second order.
 */
export function NewOrderForm({
  slug,
  setting,
  customer: initialCustomer,
  lead,
  start = null,
}: {
  slug: string;
  setting: NewOrderSettingQuery;
  customer: CustomerShape | null;
  lead: NewOrderLeadQuery["lead"];
  /** A time and employee clicked in the calendar: the free times start there. */
  start?: { at: string; employeeId: string | null } | null;
}) {
  const router = useRouter();
  const client = useClient();
  const run = useRunChange();
  const toast = useToast();
  const shell = useShell();
  const canPlan = useCan("schedule.manage");
  const canCreateCustomer = useCan("customer.manage");
  // In the demo, or in a read-only company, the order can be filled in but not created (PILOT-F10).
  const readOnly = useReadOnlyReason();
  const { currency, country, timeZone } = setting.tenant;
  const locations = setting.locations.nodes.filter((location) => !location.archivedAt);
  const services = setting.catalogItems.nodes.filter((item) => !item.archivedAt);
  const keyCounter = useRef(0);
  const lineKey = useCallback(() => `line-${++keyCounter.current}`, []);

  const [customer, setCustomer] = useState<PickedCustomer | null>(initialCustomer ? picked(initialCustomer) : null);
  const [name, setName] = useState("");
  const [addressId, setAddressId] = useState<string>(initialCustomer?.addresses[0]?.id ?? "");
  const [locationId, setLocationId] = useState(locations[0]?.id ?? "");
  // A company with one service sells only that, so its first line starts with it (#366).
  const [lines, setLines] = useState<LineDraft[]>(() => [{ key: "line-0", itemId: services.length === 1 ? services[0].id : "", quantity: "1", unitPrice: "", discount: "" }]);
  const [withoutTime, setWithoutTime] = useState(!canPlan);
  const [hold, setHold] = useState<Hold | null>(null);
  const [creating, setCreating] = useState<CustomerPrefill | null>(null);
  const [errors, setErrors] = useState<{ customer?: string; lines?: string; name?: string }>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const progress = useRef<Progress>(freshProgress());
  // The order once it is created, for the page; the ref keeps the steps for the next try.
  const [created, setCreated] = useState<Progress["order"]>(null);
  const minutesLeft = useMinutesLeft(hold?.holdExpiresAt ?? null);
  const location = locations.find((entry) => entry.id === locationId) ?? locations[0];
  const zone = location?.timeZone ?? timeZone;

  const complete = useMemo(() => lines.map((line) => ({ key: line.key, input: lineInput(line, currency) })).filter((entry) => entry.input !== null), [lines, currency]);
  // The total follows the typed lines after a pause; the text of the input keeps it stable between renders.
  const typed = JSON.stringify({ locationId: location?.id ?? null, lines: complete.map((entry) => entry.input) });
  const settled = useDebounced(typed, PRICING_DELAY_MS);
  const pricingInput = useMemo(() => JSON.parse(settled) as { locationId: string | null; lines: NonNullable<ReturnType<typeof lineInput>>[] }, [settled]);
  const [{ data: priced }] = useQuery({ query: OrderPricingDocument, variables: { input: pricingInput }, pause: pricingInput.lines.length === 0 });
  const totals = useMemo(() => {
    const byKey: Record<string, string> = {};
    if (priced && priced.pricing.lines.length === complete.length) complete.forEach((entry, index) => (byKey[entry.key] = priced.pricing.lines[index].total.amount));
    return byKey;
  }, [priced, complete]);
  // A discount above quantity × price: the server refuses it, so the line says why instead of losing its total (#250).
  const lineErrors = useMemo(() => {
    const byKey: Record<string, string> = {};
    for (const entry of complete) {
      const discount = entry.input!.discount ? BigInt(entry.input!.discount.amount) : null;
      const unit = entry.input!.unitPrice?.amount ?? services.find((item) => item.id === entry.input!.catalogItemId)?.basePrice?.amount ?? null;
      if (discount !== null && unit !== null && discount > grossOf(entry.input!.quantity, BigInt(unit))) byKey[entry.key] = t("lines.discountTooHigh");
    }
    return byKey;
  }, [complete, services]);
  const itemIds = useMemo(() => [...new Set(complete.map((entry) => entry.input!.catalogItemId))], [complete]);
  // Each line counts once, whatever its quantity, as on the page of the order (MVP-B7).
  const suggested = suggestedMinutes(complete.map((entry) => services.find((item) => item.id === entry.input!.catalogItemId)?.durationMinutes));

  const searchCustomers = useCallback(
    async (text: string) => {
      const result = await client.query(CustomerChoicesDocument, { search: text || null }, { requestPolicy: "network-only" }).toPromise();
      return (result.data?.customers.nodes ?? []).map(picked);
    },
    [client],
  );

  const chooseCustomer = (option: EntityOption | null) => {
    const next = option as PickedCustomer | null;
    setCustomer(next);
    setAddressId(next?.addresses[0]?.id ?? "");
    setErrors((current) => ({ ...current, customer: undefined }));
  };

  const save = async () => {
    const found: typeof errors = {};
    if (!customer) found.customer = t("newOrder.customerNeeded");
    if (complete.length === 0 || complete.length !== lines.length) found.lines = t("newOrder.linesNeeded");
    if (name.trim().length > ORDER_NAME_MAX) found.name = t("errors.tooLongMax", { max: ORDER_NAME_MAX });
    setErrors(found);
    if (found.customer || found.lines || found.name) return;
    // Every location may be archived; an order needs one (#154).
    if (!location) return setProblem(t("newOrder.noLocation"));
    setSaving(true);
    setProblem(null);
    const state = progress.current;
    if (!state.order) {
      const input = { name: name.trim() || null, customerId: customer!.id, addressId: addressId || null, locationId: location.id, leadId: lead?.id ?? null, lines: complete.map((entry) => ({ ...entry.input!, fulfilment: "APPOINTMENT" as const })) };
      const outcome = await run(OrderCreateDocument, { input }, "orderCreate", state.keys.create);
      if (outcome.kind !== "ok") {
        setSaving(false);
        return setProblem(failureText(outcome));
      }
      state.order = outcome.value as Progress["order"];
      setCreated(state.order);
    }
    const order = state.order!;
    const planned = !withoutTime && canPlan && hold !== null && minutesLeft !== 0;
    if (planned && !state.holdAttached) {
      const attached = await run(
        AppointmentHoldDocument,
        {
          id: hold.id,
          version: hold.version,
          input: { orderId: order.id, kind: addressId ? "ON_SITE" : "ON_PREMISES", startsAt: hold.startsAt, endsAt: hold.endsAt, addressId: addressId || null, locationId: location.id, employeeIds: hold.assignees.map((person) => person.id) },
        },
        "appointmentHold",
        state.keys.hold,
      );
      if (attached.kind !== "ok") {
        setSaving(false);
        if (attached.kind === "refused" && attached.errors[0]?.reason === "hold_expired") setHold(null);
        state.keys.hold = newKey();
        return setProblem(t("newOrder.savedRequested", { number: order.number, reason: failureText(attached) }));
      }
      // The hold now belongs to the order and has a new version: a later choice of time moves it with both (#154).
      setHold(attached.value as Hold);
      state.holdAttached = true;
    }
    if (planned) {
      const confirmed = await run(OrderConfirmDocument, { id: order.id, version: order.version }, "orderConfirm", state.keys.confirm);
      if (confirmed.kind !== "ok") {
        setSaving(false);
        return setProblem(t("newOrder.savedRequested", { number: order.number, reason: failureText(confirmed) }));
      }
      toast({ tone: "success", message: t("newOrder.confirmed", { number: order.number }) });
    } else {
      toast({
        tone: "success",
        message: order.expiresAt ? t("newOrder.requested", { number: order.number, time: formatMoment(order.expiresAt, zone) }) : t("newOrder.requestedPlain", { number: order.number }),
      });
    }
    progress.current = freshProgress();
    router.push(orderHref(slug, order.id));
  };

  return (
    <div className="flex max-w-4xl flex-col gap-8">
      {!location && <Callout tone="warning">{t("newOrder.noLocation")}</Callout>}
      {lead?.need && <Callout tone="info">{t("newOrder.leadNeeds", { need: lead.need })}</Callout>}
      <section aria-labelledby="new-order-customer" className="flex flex-col gap-3">
        <h2 id="new-order-customer" className="text-lg font-semibold">
          {t("newOrder.customer")}
        </h2>
        {lead && !lead.customer && !customer && canCreateCustomer && (
          <Callout
            tone="info"
            action={
              <Button onClick={() => setCreating({ displayName: lead.contactName, phone: lead.contactPhone, email: lead.contactEmail, withAddress: true })}>{t("newOrder.customerFromLead")}</Button>
            }
          >
            {t("newOrder.leadWithoutCustomer")}
          </Callout>
        )}
        <EntityPicker
          label={t("newOrder.customer")}
          labelHidden
          value={customer}
          search={searchCustomers}
          onChange={chooseCustomer}
          placeholder={t("newOrder.customerPlaceholder")}
          createLabel={canCreateCustomer ? (text) => (text ? t("newOrder.newCustomerNamed", { name: text }) : t("newOrder.newCustomer")) : undefined}
          onCreate={canCreateCustomer ? (text) => setCreating({ displayName: text, withAddress: true }) : undefined}
          error={errors.customer}
        />
        {customer && (
          <div className="flex flex-col gap-1">
            <label htmlFor="new-order-address" className="font-medium">
              {t("newOrder.address")}
            </label>
            <select id="new-order-address" value={addressId} onChange={(event) => setAddressId(event.target.value)} className="min-h-control-touch lg:min-h-control rounded-control border border-border-input bg-surface px-3">
              {customer.addresses.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {[formatAddress(entry.address), entry.label].filter(Boolean).join(" · ")}
                </option>
              ))}
              <option value="">{t("newOrder.atLocation")}</option>
            </select>
          </div>
        )}
        {locations.length > 1 && (
          <div className="flex flex-col gap-1">
            <label htmlFor="new-order-location" className="font-medium">
              {t("newOrder.location")}
            </label>
            <select id="new-order-location" value={locationId} onChange={(event) => setLocationId(event.target.value)} className="min-h-control-touch lg:min-h-control rounded-control border border-border-input bg-surface px-3">
              {locations.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </section>
      <div className="flex max-w-xl flex-col gap-1">
        <label htmlFor="new-order-name" className="font-medium">
          {t("newOrder.name")} <span className="text-sm font-normal text-text-muted">({t("common.optional")})</span>
        </label>
        <input
          id="new-order-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-describedby="new-order-name-hint"
          aria-invalid={errors.name ? true : undefined}
          autoComplete="off"
          className="min-h-control-touch lg:min-h-control rounded-control border border-border-input bg-surface px-3"
        />
        <p id="new-order-name-hint" className={errors.name ? "text-sm text-danger" : "text-sm text-text-muted"}>
          {errors.name ?? t("newOrder.nameHint")}
        </p>
      </div>
      <section className="flex flex-col gap-3">
        <LineItemsEditor
          label={t("newOrder.services")}
          lines={lines}
          choices={services.map((item) => ({ id: item.id, name: item.name, price: item.basePrice?.amount ?? null }))}
          currency={currency}
          totals={totals}
          errors={lineErrors}
          onChange={setLines}
          newKey={lineKey}
        />
        {errors.lines && <p className="text-sm font-medium text-danger">{errors.lines}</p>}
        {priced && complete.length > 0 && (
          <dl className="ml-auto grid w-full max-w-xs grid-cols-2 gap-1 text-right" aria-live="polite">
            <dt className="text-text-muted">{t("newOrder.subtotal")}</dt>
            <dd>{formatMoney(priced.pricing.subtotal.amount, currency)}</dd>
            <dt className="text-text-muted">{t("newOrder.tax")}</dt>
            <dd>{formatMoney(priced.pricing.tax.amount, currency)}</dd>
            <dt className="font-semibold">{t("newOrder.total")}</dt>
            <dd className="font-semibold">{formatMoney(priced.pricing.total.amount, currency)}</dd>
          </dl>
        )}
      </section>
      <section aria-labelledby="new-order-time" className="flex flex-col gap-3">
        <h2 id="new-order-time" className="text-lg font-semibold">
          {t("newOrder.time")}
        </h2>
        {!canPlan ? (
          <p className="text-text-muted">{t("newOrder.officePlans")}</p>
        ) : (
          <>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={withoutTime} onChange={(event) => setWithoutTime(event.target.checked)} className="size-5" />
              {t("newOrder.withoutTime")}
            </label>
            {withoutTime ? (
              <p className="text-text-muted">{t("newOrder.withoutTimeHint")}</p>
            ) : location ? (
              <SlotPicker zone={zone} itemIds={itemIds} suggestedMinutes={suggested} locationId={location.id} addressId={addressId || null} orderId={created?.id ?? null} hold={hold} onHold={setHold} start={start} />
            ) : null}
          </>
        )}
      </section>
      {problem && (
        <Callout
          tone="danger"
          live
          action={
            created ? (
              <Button onClick={() => router.push(orderHref(slug, created.id))}>{t("newOrder.openOrder", { number: created.number })}</Button>
            ) : undefined
          }
        >
          {problem}
        </Callout>
      )}
      <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
        <Button onClick={() => router.back()}>{t("common.cancel")}</Button>
        <Button tone="primary" pending={saving} disabledReason={readOnly ?? undefined} onClick={() => void save()}>
          {created ? t("newOrder.tryAgain") : !withoutTime && canPlan && hold ? t("newOrder.createAndConfirm") : t("newOrder.create")}
        </Button>
      </div>
      {creating && (
        <CustomerDrawer
          slug={shell.slug}
          customer={null}
          country={country}
          prefill={creating}
          onClose={() => setCreating(null)}
          onSaved={(saved) => {
            setCreating(null);
            chooseCustomer(picked(saved));
          }}
        />
      )}
    </div>
  );
}
