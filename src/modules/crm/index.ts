// Customers, leads and notes: MVP-B6.
export { crmResolvers } from "./graphql";
export { addCustomerInUseCheck, customerForLead, mustSendLeadEvent, sendLeadEvent, setUpCrm } from "./commands";
export { customersInRange, leadsInRange, leadsOf, LEAD_INCLUDE } from "./queries";
