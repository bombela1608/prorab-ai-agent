// Orders and their lines: MVP-B6.
export { orderResolvers } from "./graphql";
export { REQUEST_EXPIRED, UNCONFIRMED_ORDER_HOURS } from "./commands";
export { ordersInRange } from "./queries";

import { linkOrders } from "@/modules/crm";
import { linkInvoiceOrders } from "@/modules/finance";
import { linkVisitOrders } from "@/modules/schedule";
import { ordersByIds, ordersInRange, ordersWinning } from "./queries";

// Customers and leads show their orders: the order that won a lead, and orders on the timeline of a customer.
linkOrders({ ordersInRange, wonBy: ordersWinning });
// Visits show their order.
linkVisitOrders(ordersByIds);
// Invoices and payments show their order; own ones are those of own orders.
linkInvoiceOrders(ordersInRange, ordersByIds);
