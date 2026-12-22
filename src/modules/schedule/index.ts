// Free times, visits and time off: MVP-B7.
import { addHistorySubject } from "@/platform/transitions/history";
import { visitsInRange } from "./queries";
export { scheduleResolvers } from "./graphql";
export { linkVisitOrders, visitsOfOrders, visitsInRange, OPEN_STATUSES } from "./queries";
export { TIME_OFF_KINDS, isTimeOffKind, HOLD_MINUTES } from "./rules";
export { registerScheduleHandlers, subscribeScheduleChanged, SCHEDULE_TOPIC } from "./live";

// Visits show their status changes to those who may read the visit.
addHistorySubject("APPOINTMENT", { permission: "schedule.read", reaches: async (tx, filter, id) => (await tx.appointment.count({ where: { AND: [{ id }, visitsInRange(filter)] } })) > 0 });
export { onlineLocation, type OnlineLocation } from "./areas";
export { postalCodeOf } from "./postal-codes";
