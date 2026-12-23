// The records of a customer that a merge moves to the target (PILOT-B9, "Decided": merging finds its tables through a
// list in code). A test fails when a table with `customer_id` is in neither list, so a new table is not forgotten.

/** Tables whose rows move with `customer_id`, in this order. Contacts and reminder choices are moved on their own. */
export const MOVED_TABLES = ["customer_address", "lead", "price_list", "quote", "sales_order", "invoice", "payment", "conversation", "consent", "customer_account"] as const;

/** Tables with `customer_id` that the merge handles row by row: a value of the target wins over the same one. */
export const MERGED_TABLES = ["customer_contact", "notification_preference"] as const;

/** Tables whose rows name a customer as their subject (`subject_type`, `subject_id`) and move: tasks and files. */
export const SUBJECT_TABLES = ["task", "attachment"] as const;

// Notes are not in the list: they cannot be changed (MVP-B6, decided, and app_runtime has no UPDATE on `note`), so the
// merge copies them to the target and the originals stay on the archived source.

/** Records whose signed links stop working when they move: their `link_version` rises (PILOT-B4, B7). */
export const LINKED_TABLES = ["quote", "invoice"] as const;
