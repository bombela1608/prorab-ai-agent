import { taxOn } from "./rules";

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

/** Quantity × unit price in cents, rounded half up. */
export function grossOf(quantity: string, unitPrice: bigint): bigint {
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
