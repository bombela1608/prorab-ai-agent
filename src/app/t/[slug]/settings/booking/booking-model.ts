import { z } from "zod";
import { CANCELLATION_SETTING, cancellationRule, DEFAULT_CANCELLATION, type CancellationRule } from "@/modules/company/settings";
import { HOUR_MS } from "@/platform/time/units";
import { formatClock, formatDay, formatMoney, moneyText, parseMoney } from "@/ui/format";
import { t } from "@/ui/messages";

// The page of booking rules (PILOT-F8.6, #457): the rule for late cancelling, which the server keeps under
// orders.cancellation (PILOT-B6, #451).

export const BOOKING_PATH = "/settings/booking";
/** Longest time before a visit that can count as late, as FREE_HOURS_MAX in src/modules/company/settings.ts: 30 days. */
export const FREE_HOURS_MAX = 720;
export const LATE_CHOICES = ["free", "fee", "ask"] as const;
export type LateChoice = (typeof LATE_CHOICES)[number];

/** The visit of the example that the customer reads. Only its day and time are shown, so it is read in UTC. */
const EXAMPLE_VISIT = Date.UTC(2027, 5, 12, 10, 0);

/** The rule of the company from its settings; a value that is missing or does not fit counts as the start value. */
export function cancellationOf(settings: readonly { key: string; value: unknown }[]): CancellationRule {
  const parsed = cancellationRule.safeParse(settings.find((setting) => setting.key === CANCELLATION_SETTING)?.value);
  return parsed.success ? parsed.data : DEFAULT_CANCELLATION;
}

export const bookingSchema = z
  .object({
    freeHours: z
      .string()
      .trim()
      .refine((value) => /^\d+$/.test(value) && Number(value) <= FREE_HOURS_MAX, t("booking.hoursInvalid", { max: FREE_HOURS_MAX })),
    late: z.enum(LATE_CHOICES),
    fee: z.string().refine((value) => value.trim() === "" || parseMoney(value) !== null, t("booking.feeInvalid")),
  })
  .refine((values) => values.late !== "fee" || BigInt(parseMoney(values.fee) ?? "0") > BigInt(0), { message: t("booking.feeNeeded"), path: ["fee"] });

export type BookingValues = z.infer<typeof bookingSchema>;

/** The rule as values of the form: an amount field is empty for no fee. */
export function valuesOf(rule: CancellationRule): BookingValues {
  return { freeHours: String(rule.freeHours), late: rule.late, fee: rule.fee > 0 ? moneyText(String(rule.fee)) : "" };
}

/** The values of the form as the rule that is saved. Call it with values that passed bookingSchema. */
export function ruleOf(values: BookingValues): CancellationRule {
  return { freeHours: Number(values.freeHours.trim()), late: values.late, fee: Number(parseMoney(values.fee) ?? "0") };
}

/** What a customer reads about cancelling, for a visit on the example day. */
export function customerSentence(rule: CancellationRule, currency: string): { visit: string; text: string } {
  const moment = (at: number) => {
    const iso = new Date(at).toISOString();
    return `${formatDay(iso, "UTC", "en-US", EXAMPLE_VISIT)}, ${formatClock(iso, "UTC")}`;
  };
  const visit = moment(EXAMPLE_VISIT);
  if (rule.late === "free") return { visit, text: t("booking.customer.free") };
  const until = moment(EXAMPLE_VISIT - rule.freeHours * HOUR_MS);
  const after = rule.late === "fee" ? t("booking.customer.afterFee", { fee: formatMoney(String(rule.fee), currency) }) : t("booking.customer.afterAsk");
  return { visit, text: t("booking.customer.until", { until, after }) };
}
