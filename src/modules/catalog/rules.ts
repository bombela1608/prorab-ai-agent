// Rules of services and tax that both the pages and the server use.
// See MVP-B6 in docs/milestones/mvp/backend.md and tax_rate in docs/data-model/05-catalog.md.

/** Decimals of a tax rate entered in percent, such as 8.875. */
export const TAX_PERCENT_DECIMALS = 4;
/** A rate is below 100 %: the data model stores it as a fraction below 1. */
export const TAX_PERCENT_LIMIT = 100;
/** Decimals of a rate stored as a fraction: the four of the percent and two more. */
const RATE_DECIMALS = TAX_PERCENT_DECIMALS + 2;
/** The tax category of the MVP. Each company has one valid rate at a time. */
export const STANDARD_TAX_CATEGORY = "standard";

/** The unit a new service suggests. */
export const DEFAULT_SERVICE_UNIT = "visit";
/** Longest name and unit of a service. See "Texts" in docs/milestones/README.md#values. */
export const SERVICE_TEXT_MAX = 200;
export const MINUTES_PER_HOUR = 60;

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
