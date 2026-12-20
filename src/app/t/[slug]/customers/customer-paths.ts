/** Name of the URL parameter that opens the form of a new customer. */
export const NEW_CUSTOMER_PARAM = "new";
/** Name of the URL parameter of the view of a customer page. */
export const TAB_PARAM = "tab";
export const CUSTOMER_TABS = ["timeline", "orders", "invoices", "notes", "tasks"] as const;
export type CustomerTab = (typeof CUSTOMER_TABS)[number];

export const customersHref = (slug: string) => `/t/${encodeURIComponent(slug)}/customers`;
export const customerHref = (slug: string, id: string) => `${customersHref(slug)}/${encodeURIComponent(id)}`;
export const customerImportHref = (slug: string) => `${customersHref(slug)}/import`;
