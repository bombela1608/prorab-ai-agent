"use client";

import { useRouter } from "next/navigation";
import { useCallback, useMemo } from "react";
import { useWatch } from "react-hook-form";
import { CancellationRuleSetDocument } from "@/generated/graphql/staff";
import { CANCELLATION_SETTING, type CancellationRule } from "@/modules/company/settings";
import { useRunChange } from "@/ui/data/client";
import { MoneyField, RadioField, TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { t } from "@/ui/messages";
import { useToast } from "@/ui/toast";
import { bookingSchema, customerSentence, LATE_CHOICES, ruleOf, valuesOf, type BookingValues } from "./booking-model";

/** What the customer reads with the values typed now; values that do not fit yet show the saved rule. */
function CustomerReads({ saved, currency }: { saved: CancellationRule; currency: string }) {
  const values = useWatch() as BookingValues;
  const parsed = bookingSchema.safeParse(values);
  const { visit, text } = customerSentence(parsed.success ? ruleOf(parsed.data) : saved, currency);
  return (
    <figure className="rounded-control bg-surface-muted p-3">
      <figcaption className="mb-1 text-sm text-text-muted">{t("booking.customerReads", { visit })}</figcaption>
      <blockquote>{text}</blockquote>
    </figure>
  );
}

/**
 * The rule for late cancelling: how many hours before the visit a cancellation is late, and then whether it is free,
 * the fee is charged, or the office decides each time. An example shows what the customer reads.
 */
export function BookingView({ rule, currency }: { rule: CancellationRule; currency: string }) {
  const run = useRunChange();
  const router = useRouter();
  const toast = useToast();
  const defaults = useMemo(() => valuesOf(rule), [rule]);
  const submit = useCallback((values: BookingValues, attempt: Attempt) => run(CancellationRuleSetDocument, { key: CANCELLATION_SETTING, value: ruleOf(values) }, "tenantSettingSet", attempt.key), [run]);
  const options = LATE_CHOICES.map((value) => ({ value, label: t(`booking.late.${value}`), hint: t(`booking.lateHint.${value}`) }));
  return (
    <section aria-labelledby="booking-cancel" className="flex max-w-2xl flex-col gap-4 rounded-card border border-border bg-surface p-4 sm:p-6">
      <h2 id="booking-cancel" className="text-lg font-semibold">
        {t("booking.cancelTitle")}
      </h2>
      <Form
        id="booking"
        schema={bookingSchema}
        defaultValues={defaults}
        submit={submit}
        onSaved={() => {
          toast({ tone: "success", message: t("booking.saved") });
          router.refresh();
        }}
      >
        <TextField name="freeHours" label={t("booking.freeHours")} hint={t("booking.freeHoursHint")} inputMode="numeric" autoComplete="off" required />
        <RadioField name="late" label={t("booking.lateQuestion")} options={options} />
        <MoneyField name="fee" label={t("booking.fee")} hint={t("booking.feeHint")} currency={currency} />
        <CustomerReads saved={rule} currency={currency} />
      </Form>
    </section>
  );
}
