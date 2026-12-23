"use client";

import { useParams, useRouter } from "next/navigation";
import { useCallback, useMemo } from "react";
import { useWatch } from "react-hook-form";
import { z } from "zod";
import { TaxRateSaveDocument, type TaxRatesQuery } from "@/generated/graphql/staff";
import { percentToRate, rateToPercent, STANDARD_TAX_CATEGORY, taxOn, taxPercentProblem } from "@/modules/catalog/rules";
import { DataTable, type Column } from "@/ui/data-table";
import { useRunChange } from "@/ui/data/client";
import { EmptyState } from "@/ui/empty-state";
import { TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { formatCalendarDate, formatMoney } from "@/ui/format";
import { t, type MessageKey } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { useToast } from "@/ui/toast";
import { RECORD_SECTION, RECORD_SECTION_TITLE } from "@/ui/record-section";
import { BackToStart, useFromStart } from "../../back-to-start";

type Rate = TaxRatesQuery["taxRates"][number];

/** The amount of the example, in cents: 100 in the currency of the company. */
const EXAMPLE_CENTS = BigInt(10000);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const PROBLEM_TEXT: Record<NonNullable<ReturnType<typeof taxPercentProblem>>, MessageKey> = {
  required: "errors.required",
  invalid: "errors.invalid",
  too_many_decimals: "tax.too_many_decimals",
  too_high: "tax.too_high",
};

const schema = z.object({
  rate: z.string().superRefine((value, issues) => {
    const problem = taxPercentProblem(value);
    if (problem) issues.addIssue({ code: "custom", message: t(PROBLEM_TEXT[problem]) });
  }),
  validFrom: z.string().regex(ISO_DATE, t("errors.required")),
});

type Values = z.infer<typeof schema>;

const percent = (rate: string) => t("tax.percent", { rate: rateToPercent(rate) });

/** "Example: $100.00 + $8.88 tax = $108.88" for the rate in the field, once it is valid. */
function Example({ currency }: { currency: string }) {
  const value = useWatch<Values, "rate">({ name: "rate" });
  if (taxPercentProblem(value ?? "")) return null;
  const tax = taxOn(EXAMPLE_CENTS, percentToRate(value));
  return (
    <p className="text-base text-text" aria-live="polite">
      {t("tax.example", { net: formatMoney(EXAMPLE_CENTS, currency), tax: formatMoney(tax, currency), gross: formatMoney(EXAMPLE_CENTS + tax, currency) })}
    </p>
  );
}

const columns: Column<Rate>[] = [
  { key: "rate", header: t("tax.columnRate"), cell: (rate) => percent(rate.rate), primary: true },
  { key: "validFrom", header: t("tax.columnValidFrom"), cell: (rate) => formatCalendarDate(rate.validFrom) },
];

/**
 * The form of the rate, with an example, the rates that start later and the earlier rates. A saved rate is a new rate
 * from its first day.
 */
export function TaxView({
  current,
  upcoming,
  earlier,
  today,
  country,
  currency,
}: {
  current: Rate | null;
  upcoming: Rate[];
  earlier: Rate[];
  today: string;
  country: string;
  currency: string;
}) {
  const run = useRunChange();
  const router = useRouter();
  const toast = useToast();
  const fromStart = useFromStart();
  const { slug } = useParams<{ slug: string }>();
  const defaults = useMemo<Values>(() => ({ rate: current ? rateToPercent(current.rate) : "", validFrom: today }), [current, today]);
  const submit = useCallback(
    (values: Values, attempt: Attempt) =>
      run(
        TaxRateSaveDocument,
        { jurisdiction: country, taxCategory: STANDARD_TAX_CATEGORY, rate: percentToRate(values.rate), validFrom: values.validFrom },
        "taxRateSave",
        attempt.key,
      ),
    [run, country],
  );

  return (
    <>
      <BackToStart />
      <PageHeader title={t("tax.title")} />
      <div className="flex max-w-xl flex-col gap-8">
        <section className={RECORD_SECTION}>
          <p className="mb-4 text-sm text-text-muted">
            {current ? t("tax.current", { rate: percent(current.rate), date: formatCalendarDate(current.validFrom) }) : t("tax.noCurrent")}
          </p>
          <Form
            id="tax-rate"
            schema={schema}
            defaultValues={defaults}
            submit={submit}
            onSaved={() => {
              toast({ tone: "success", message: t("tax.saved") });
              if (fromStart) router.push(`/t/${encodeURIComponent(slug)}`);
              else router.refresh();
            }}
          >
            <TextField name="rate" label={t("tax.rate")} hint={t("tax.rateHint")} inputMode="decimal" autoComplete="off" required />
            <TextField name="validFrom" label={t("tax.validFrom")} type="date" required />
            <Example currency={currency} />
            <p className="text-sm text-text-muted">{t("tax.note")}</p>
          </Form>
        </section>
        {upcoming.length > 0 && (
          <section>
            <h2 className={RECORD_SECTION_TITLE}>{t("tax.upcoming")}</h2>
            <DataTable caption={t("tax.upcoming")} columns={columns} rows={upcoming} empty={null} />
          </section>
        )}
        <section>
          <h2 className={RECORD_SECTION_TITLE}>{t("tax.earlier")}</h2>
          <DataTable caption={t("tax.earlier")} columns={columns} rows={earlier} empty={<EmptyState title={t("tax.noEarlier")} />} />
        </section>
      </div>
    </>
  );
}
