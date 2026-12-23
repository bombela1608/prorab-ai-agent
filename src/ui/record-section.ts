// The look of the parts of a record page, such as an order or an invoice, so every record page shows its parts the
// same way as the blocks of the dashboard. Pages keep their own elements and landmarks and only take these classes.

/** A part of a record page: a card with its title, such as Services or Payments. */
export const RECORD_SECTION = "rounded-card border border-border bg-surface p-5 shadow-card sm:p-6";

/** The title of a part of a record page. */
export const RECORD_SECTION_TITLE = "mb-3 text-lg font-bold tracking-heading text-text";

/** The header row of a table in a part of a record page. */
export const RECORD_TABLE_HEAD = "border-b border-border text-sm font-bold text-text-muted [&>th]:pb-2";

/** The main numbers of a record, such as the total and the balance of an invoice: a card with one column per number. */
export const RECORD_SUMMARY = "grid grid-cols-2 gap-4 rounded-card border border-border bg-surface p-5 shadow-card sm:grid-cols-4 sm:p-6";

/** A number in the summary of a record. */
export const RECORD_NUMBER = "text-2xl font-bold tracking-heading text-text tabular-nums";
