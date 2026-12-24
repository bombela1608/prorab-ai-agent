// Customers, leads and notes: MVP-B6.
import { addHistorySubject } from "@/platform/transitions/history";
import { leadsInRange } from "./queries";
export { crmResolvers } from "./graphql";
export { customerForLead, customerFromChat, mustSendLeadEvent, sendLeadEvent, setUpCrm } from "./commands";
export { mergedCustomerError } from "./merged";
export { customersByIds, customersWhere, linkFinance, linkOrders, customersInRange, leadsInRange, leadsOf, LEAD_INCLUDE, readLeads, readPipelines, TIMELINE_SHOWN, transitionEntry, type TimelineEntry } from "./queries";

// Leads show their status changes to those who may read the lead.
addHistorySubject("LEAD", { permission: "lead.read", reaches: async (tx, filter, id) => (await tx.lead.count({ where: { AND: [{ id }, leadsInRange(filter)] } })) > 0 });
