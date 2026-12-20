// Rules of services and tax that both the pages and the server use.
// See MVP-B6 in docs/milestones/mvp/backend.md and tax_rate in docs/data-model/05-catalog.md.

/** Decimals of a tax rate entered in percent, such as 8.875. */
export const TAX_PERCENT_DECIMALS = 4;
/** A rate is below 100 %: the data model stores it as a fraction below 1. */
export const TAX_PERCENT_LIMIT = 100;
/** Decimals of a rate stored as a fraction: the four of the percent and two more. */
export const RATE_DECIMALS = TAX_PERCENT_DECIMALS + 2;
/** The tax category of the MVP. Each company has one valid rate at a time. */
export const STANDARD_TAX_CATEGORY = "standard";

/** The unit a new service suggests. */
export const DEFAULT_SERVICE_UNIT = "visit";
/** Longest name and unit of a service. See "Texts" in docs/milestones/README.md#values. */
export const SERVICE_TEXT_MAX = 200;
/**
 * Where a service saved without a place is done: at the customer, who then needs an address, as all services were
 * before PILOT-B3. The other place is `location`, a location of the company. The column has this default too, so code
 * that saves an item without a place keeps working; only a service needs one, and readers ignore it on other kinds.
 */
export const DEFAULT_SERVICE_PLACE = "customer";
export const MINUTES_PER_HOUR = 60;
/** Longest duration of a service: a week, 168 hours. Longer work is booked as several visits (#167). */
export const SERVICE_DURATION_MAX_MINUTES = 7 * 24 * MINUTES_PER_HOUR;

/** Why a duration of a service in minutes is refused, or null. The form, the server and the mock API use it. */
export function durationProblem(minutes: number | null | undefined): "required" | "too_short" | "too_long" | null {
  if (minutes == null) return "required";
  if (minutes < 1) return "too_short";
  if (minutes > SERVICE_DURATION_MAX_MINUTES) return "too_long";
  return null;
}

const PERCENT = /^\d+(\.\d+)?$/;

export type TaxPercentProblem = "required" | "invalid" | "too_many_decimals" | "too_high";

/** Why a tax rate in percent is refused, or null. */
export function taxPercentProblem(text: string): TaxPercentProblem | null {
  const value = text.trim();
  if (!value) return "required";
  if (!PERCENT.test(value)) return "invalid";
  if ((value.split(".")[1] ?? "").length > TAX_PERCENT_DECIMALS) return "too_many_decimals";
  if (Number(value) >= TAX_PERCENT_LIMIT) return "too_high";
  return null;
}

function shift(text: string, decimals: number): bigint {
  const [whole, fraction = ""] = text.trim().split(".");
  return BigInt(whole + fraction.padEnd(decimals, "0").slice(0, decimals));
}

function unshift(value: bigint, decimals: number): string {
  const digits = value.toString().padStart(decimals + 1, "0");
  const fraction = digits.slice(-decimals).replace(/0+$/, "");
  return fraction ? `${digits.slice(0, -decimals)}.${fraction}` : digits.slice(0, -decimals);
}

/** "8.875" percent as the stored rate "0.08875". Exact, without floating point. */
export function percentToRate(percent: string): string {
  return unshift(shift(percent, TAX_PERCENT_DECIMALS), RATE_DECIMALS);
}

/** The stored rate "0.08875" as "8.875" percent. */
export function rateToPercent(rate: string): string {
  return unshift(shift(rate, RATE_DECIMALS), TAX_PERCENT_DECIMALS);
}

/** Tax in cents on an amount in cents, rounded half up. */
export function taxOn(cents: bigint, rate: string): bigint {
  const scale = BigInt(10) ** BigInt(RATE_DECIMALS);
  return (cents * shift(rate, RATE_DECIMALS) + scale / BigInt(2)) / scale;
}

/**
 * The rates of a company by their first day: the current one is the newest that has started, `upcoming` start after
 * `today` (soonest first) and `earlier` are the ones it replaced (newest first). Days are ISO dates, which sort as text.
 */
export function ratesByDay<Rate extends { validFrom: string }>(rates: readonly Rate[], today: string) {
  const newest = [...rates].sort((a, b) => b.validFrom.localeCompare(a.validFrom));
  const started = newest.filter((rate) => rate.validFrom <= today);
  return {
    current: started[0] ?? null,
    upcoming: newest.filter((rate) => rate.validFrom > today).reverse(),
    earlier: started.slice(1),
  };
}
