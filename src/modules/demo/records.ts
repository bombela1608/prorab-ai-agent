// The fixed numbers of the records that the tour opens (PILOT-F11). Without imports, so the mock API can use them too.

/** The series of document_sequence whose numbers the tour opens. */
export type Series = "sales_order" | "quote" | "invoice";

/** The numbers that the tour opens, per series of document_sequence: SO-512, Q-208, INV-1104 (PILOT-F11). */
export const DEMO_NUMBERS: Record<Series, { prefix: string; value: number }> = {
  sales_order: { prefix: "SO-", value: 512 },
  quote: { prefix: "Q-", value: 208 },
  // A year of invoices comes before the one of the tour, so it is past 1,000.
  invoice: { prefix: "INV-", value: 1104 },
};

const numberOf = (series: Series) => `${DEMO_NUMBERS[series].prefix}${DEMO_NUMBERS[series].value}`;

/**
 * The records that the tour opens (PILOT-F11). Each copy has its own ids, so the tour finds them by these fixed values
 * with demoRecordIds.
 */
export const DEMO_RECORDS = {
  order: { number: numberOf("sales_order"), customer: "Maria Perez" },
  quote: { number: numberOf("quote"), customer: "Hill Cafe" },
  invoice: { number: numberOf("invoice"), customer: "Maria Perez" },
  /** The conversation of Maria Perez about her visit. */
  conversation: { customer: "Maria Perez" },
} as const;
