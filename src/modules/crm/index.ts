// Customers, leads and notes: MVP-B6.
export { crmResolvers } from "./graphql";
export { customerForLead, mustSendLeadEvent, sendLeadEvent, setUpCrm } from "./commands";
export { customersByIds, linkOrders, customersInRange, leadsInRange, leadsOf, LEAD_INCLUDE } from "./queries";
