// MVP-B6, done when 1: twenty examples calculated by hand. `pricing`, `orderCreate` and later the invoice must give the
// same totals. Amounts are in cents; quantities and rates are decimal text. The comments show the hand calculation.

export interface PricingExample {
  name: string;
  taxRate: string;
  lines: { quantity: string; unitPrice: number; discount?: number }[];
  /** Line totals before tax, in the order of the lines. */
  lineTotals: number[];
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
}

const NY = "0.08875";

export const PRICING_EXAMPLES: PricingExample[] = [
  // 140.00 × 8.875% = 12.425 → 12.43
  { name: "one service in New York", taxRate: NY, lines: [{ quantity: "1", unitPrice: 14000 }], lineTotals: [14000], subtotal: 14000, discount: 0, tax: 1243, total: 15243 },
  // The order of the wireframe: 12.425 → 12.43 and 70.00 × 8.875% = 6.2125 → 6.21
  {
    name: "the wireframe of a new order",
    taxRate: NY,
    lines: [
      { quantity: "1", unitPrice: 14000 },
      { quantity: "1", unitPrice: 8000, discount: 1000 },
    ],
    lineTotals: [14000, 7000],
    subtotal: 21000,
    discount: 1000,
    tax: 1864,
    total: 22864,
  },
  { name: "two of one service, no tax", taxRate: "0", lines: [{ quantity: "2", unitPrice: 4999 }], lineTotals: [9998], subtotal: 9998, discount: 0, tax: 0, total: 9998 },
  // 1.5 × 90.00 = 135.00; × 8.875% = 11.98125 → 11.98
  { name: "one and a half hours", taxRate: NY, lines: [{ quantity: "1.5", unitPrice: 9000 }], lineTotals: [13500], subtotal: 13500, discount: 0, tax: 1198, total: 14698 },
  // 0.25 × 3.33 = 0.8325 → 0.83
  { name: "a quarter rounds down", taxRate: "0", lines: [{ quantity: "0.25", unitPrice: 333 }], lineTotals: [83], subtotal: 83, discount: 0, tax: 0, total: 83 },
  // 0.5 × 0.01 = 0.005 → 0.01
  { name: "half a cent rounds up", taxRate: "0", lines: [{ quantity: "0.5", unitPrice: 1 }], lineTotals: [1], subtotal: 1, discount: 0, tax: 0, total: 1 },
  // 3 × 19.99 = 59.97 − 5.00 = 54.97; × 8.875% = 4.8785875 → 4.88
  { name: "a discount before tax", taxRate: NY, lines: [{ quantity: "3", unitPrice: 1999, discount: 500 }], lineTotals: [5497], subtotal: 5497, discount: 500, tax: 488, total: 5985 },
  { name: "a free service", taxRate: NY, lines: [{ quantity: "1", unitPrice: 0 }], lineTotals: [0], subtotal: 0, discount: 0, tax: 0, total: 0 },
  { name: "a discount of the whole price", taxRate: NY, lines: [{ quantity: "1", unitPrice: 10000, discount: 10000 }], lineTotals: [0], subtotal: 0, discount: 10000, tax: 0, total: 0 },
  // 0.01 × 8.875% = 0.0008875 → 0.00
  { name: "tax on one cent", taxRate: NY, lines: [{ quantity: "1", unitPrice: 1 }], lineTotals: [1], subtotal: 1, discount: 0, tax: 0, total: 1 },
  // 0.06 × 8.875% = 0.005325 → 0.01
  { name: "tax just above half a cent", taxRate: NY, lines: [{ quantity: "1", unitPrice: 6 }], lineTotals: [6], subtotal: 6, discount: 0, tax: 1, total: 7 },
  // 56.34 × 8.875% = 5.000175 → 5.00
  { name: "tax just above five dollars", taxRate: NY, lines: [{ quantity: "1", unitPrice: 5634 }], lineTotals: [5634], subtotal: 5634, discount: 0, tax: 500, total: 6134 },
  // 56.33 × 8.875% = 4.9992875 → 5.00
  { name: "tax just below five dollars", taxRate: NY, lines: [{ quantity: "1", unitPrice: 5633 }], lineTotals: [5633], subtotal: 5633, discount: 0, tax: 500, total: 6133 },
  // 7 × 12.50 = 87.50; × 7.25% = 6.34375 → 6.34
  { name: "seven at 7.25%", taxRate: "0.0725", lines: [{ quantity: "7", unitPrice: 1250 }], lineTotals: [8750], subtotal: 8750, discount: 0, tax: 634, total: 9384 },
  // 10.00 × 7.25% = 0.725 → 0.73
  { name: "tax of exactly half a cent rounds up", taxRate: "0.0725", lines: [{ quantity: "1", unitPrice: 1000 }], lineTotals: [1000], subtotal: 1000, discount: 0, tax: 73, total: 1073 },
  // Per line: 20.00 × 8.875% = 1.775 → 1.78, twice = 3.56. On the sum it would be 3.55.
  {
    name: "tax is rounded per line",
    taxRate: NY,
    lines: [
      { quantity: "1", unitPrice: 2000 },
      { quantity: "1", unitPrice: 2000 },
    ],
    lineTotals: [2000, 2000],
    subtotal: 4000,
    discount: 0,
    tax: 356,
    total: 4356,
  },
  // 2.3333 × 3.00 = 6.9999 → 7.00
  { name: "a quantity with four decimals", taxRate: "0", lines: [{ quantity: "2.3333", unitPrice: 300 }], lineTotals: [700], subtotal: 700, discount: 0, tax: 0, total: 700 },
  // 0.3333 × 1.00 = 0.3333 → 0.33; × 10% = 0.033 → 0.03
  { name: "a third at 10%", taxRate: "0.1", lines: [{ quantity: "0.3333", unitPrice: 100 }], lineTotals: [33], subtotal: 33, discount: 0, tax: 3, total: 36 },
  // 999,999.99 × 8.875% = 88,749.9991125 → 88,750.00
  { name: "a large amount", taxRate: NY, lines: [{ quantity: "1", unitPrice: 99999999 }], lineTotals: [99999999], subtotal: 99999999, discount: 0, tax: 8875000, total: 108874999 },
  // 140.00 → 12.43; 2 × 25.00 − 2.50 = 47.50 → 4.215625 → 4.22; 0.75 × 60.00 = 45.00 → 3.99375 → 3.99
  {
    name: "three lines with a discount and a part",
    taxRate: NY,
    lines: [
      { quantity: "1", unitPrice: 14000 },
      { quantity: "2", unitPrice: 2500, discount: 250 },
      { quantity: "0.75", unitPrice: 6000 },
    ],
    lineTotals: [14000, 4750, 4500],
    subtotal: 23250,
    discount: 250,
    tax: 2064,
    total: 25314,
  },
];
