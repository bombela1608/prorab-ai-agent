import { scopeFilter } from "@/platform/permissions";
import { SEARCH_PER_KIND, type SearchPart } from "@/modules/search/parts";
import { customerSearch, customersInRange, leadSearch, leadsInRange } from "./queries";

// The part of customers and leads in the search (PILOT-B10).

/** Customers by name, phone or email; neither archived nor merged ones. */
export const searchCustomers: SearchPart = async (tx, context, text) => {
  if (!context.can("customer.read")) return [];
  const rows = await tx.customer.findMany({
    where: { AND: [customersInRange(scopeFilter(context, "customer.read")), { archivedAt: null, mergedIntoId: null }, customerSearch(text)] },
    include: { contacts: { where: { isPrimary: true }, orderBy: { kind: "desc" }, take: 1 } },
    orderBy: [{ displayName: "asc" }, { id: "asc" }],
    take: SEARCH_PER_KIND,
  });
  return rows.map((row) => ({ type: "CUSTOMER", id: row.id, label: row.displayName, detail: row.contacts[0]?.value ?? null, exact: false }));
};

/** Leads by name, phone, email or need. */
export const searchLeads: SearchPart = async (tx, context, text) => {
  if (!context.can("lead.read")) return [];
  const rows = await tx.lead.findMany({
    where: { AND: [leadsInRange(scopeFilter(context, "lead.read")), leadSearch(text)] },
    include: { customer: { select: { displayName: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: SEARCH_PER_KIND,
  });
  return rows.map((row) => ({
    type: "LEAD",
    id: row.id,
    label: row.contactName ?? row.customer?.displayName ?? row.contactPhone ?? row.contactEmail ?? row.id,
    detail: row.contactPhone ?? row.contactEmail ?? null,
    exact: false,
  }));
};
