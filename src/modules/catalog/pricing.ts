import { RATE_DECIMALS, taxOn } from "./rules";

// The price of document lines, for orders, quotes, invoices and `pricing`. See MVP-B6 in docs/milestones/mvp/backend.md:
// price of a line = quantity × unit price − discount, then tax on the result; each step is rounded half up to a cent,
// per line; totals are sums of lines. Money is an integer in cents. Nothing here uses floating point.

/** Decimals of a quantity, as numeric(14,4) of order_line.quantity. */
export const QUANTITY_DECIMALS = 4;
/** The largest whole part of a quantity that numeric(14,4) holds. */
const QUANTITY_WHOLE_DIGITS = 10;

const QUANTITY_SCALE = BigInt(10) ** BigInt(QUANTITY_DECIMALS);
const QUANTITY = new RegExp(`^\\d{1,${QUANTITY_WHOLE_DIGITS}}(\\.\\d{1,${QUANTITY_DECIMALS}})?$`);

/** Why a quantity is refused: not a number with up to four decimals, or not above zero. Null if it is fine. */
export function quantityProblem(text: string): "invalid" | "not_positive" | null {
  const value = text.trim();
  if (!QUANTITY.test(value)) return "invalid";
  return scaledQuantity(value) > BigInt(0) ? null : "not_positive";
}

/** A quantity such as "1.5" as an integer in ten-thousandths: 15000. */
function scaledQuantity(text: string): bigint {
  const [whole, fraction = ""] = text.trim().split(".");
  return BigInt(whole) * QUANTITY_SCALE + BigInt(fraction.padEnd(QUANTITY_DECIMALS, "0"));
}

/** A quantity in its shortest form: "1.5000" → "1.5", "2" → "2". */
export function normalQuantity(text: string): string {
  const scaled = scaledQuantity(text);
  const whole = scaled / QUANTITY_SCALE;
  const fraction = (scaled % QUANTITY_SCALE).toString().padStart(QUANTITY_DECIMALS, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

/**
 * Quantity × unit price in cents, rounded half up. A negative price, the line that subtracts a deposit (PILOT-B5), is
 * rounded the same way on its size, because division of a bigint cuts toward zero.
 */
export function grossOf(quantity: string, unitPrice: bigint): bigint {
  if (unitPrice < BigInt(0)) return -grossOf(quantity, -unitPrice);
  return (scaledQuantity(quantity) * unitPrice + QUANTITY_SCALE / BigInt(2)) / QUANTITY_SCALE;
}

export interface PriceLineInput {
  quantity: string;
  unitPrice: bigint;
  discount: bigint;
  /** A fraction, such as "0.08875". */
  taxRate: string;
}

export interface PricedLine extends PriceLineInput {
  /** Quantity × unit price − discount: the total of the line, before tax. */
  total: bigint;
  tax: bigint;
}

export interface PriceTotals {
  lines: PricedLine[];
  /** Sum of the line totals, after their discounts, before tax. */
  subtotal: bigint;
  discount: bigint;
  tax: bigint;
  /** Subtotal and tax. */
  total: bigint;
}

/**
 * The prices of lines and their totals. The caller has checked the lines: a quantity above zero, a unit price and a
 * discount of at least zero, and a discount of at most quantity × unit price.
 */
export function calculatePrice(lines: readonly PriceLineInput[]): PriceTotals {
  const priced = lines.map((line) => {
    const total = grossOf(line.quantity, line.unitPrice) - line.discount;
    return { ...line, total, tax: taxOn(total, line.taxRate) };
  });
  const sum = (pick: (line: PricedLine) => bigint) => priced.reduce((all, line) => all + pick(line), BigInt(0));
  const subtotal = sum((line) => line.total);
  const tax = sum((line) => line.tax);
  return { lines: priced, subtotal, discount: sum((line) => line.discount), tax, total: subtotal + tax };
}

/** The tax of one rate on a document, such as 8.875 % on all lines that have it. */
export interface TaxOfRate {
  /** A fraction in its shortest form, such as "0.08875". */
  rate: string;
  tax: bigint;
}

/** The totals of the stored lines of a document beside its subtotal and total: the discounts, and the tax of each rate. */
export interface LineTotals {
  discount: bigint;
  /** Highest rate first. A rate of zero has no tax and is left out. */
  taxes: TaxOfRate[];
}

/** A rate in its shortest form, "0.088750" → "0.08875", so lines with the same rate meet. */
function shortRate(rate: string): string {
  const [whole, fraction = ""] = rate.trim().split(".");
  const short = fraction.replace(/0+$/, "");
  return short ? `${BigInt(whole)}.${short}` : BigInt(whole).toString();
}

/**
 * The discounts and the tax of each rate of stored lines, whose total is the price before tax. Tax is per line and
 * rounded per line, as calculatePrice does, so the taxes add up to the tax total of the document.
 */
export function lineTotals(lines: readonly { total: bigint; discount: bigint; taxRate: string }[]): LineTotals {
  const byRate = new Map<string, bigint>();
  for (const line of lines) {
    const rate = shortRate(line.taxRate);
    byRate.set(rate, (byRate.get(rate) ?? BigInt(0)) + taxOn(line.total, rate));
  }
  // A rate in millionths, the precision of tax_rate, to compare without floating point.
  const scaled = (rate: string) => {
    const [whole, fraction = ""] = rate.split(".");
    return BigInt(whole + fraction.padEnd(RATE_DECIMALS, "0"));
  };
  const taxes = [...byRate]
    .filter(([rate]) => scaled(rate) > BigInt(0))
    .map(([rate, tax]) => ({ rate, tax }))
    .sort((a, b) => (scaled(b.rate) > scaled(a.rate) ? 1 : scaled(b.rate) < scaled(a.rate) ? -1 : 0));
  return { discount: lines.reduce((sum, line) => sum + line.discount, BigInt(0)), taxes };
}
