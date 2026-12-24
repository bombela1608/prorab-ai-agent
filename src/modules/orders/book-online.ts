import { customerFromChat } from "@/modules/crm";
import { holdAppointment } from "@/modules/schedule/commands";
import { makeSystemTask } from "@/modules/tasks/commands";
import { RefusedError, type CommandResult, type CommandScope } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { confirmOrder, createOrder } from "./commands";

// bookOnline (PILOT-B3.6): the booking of a card of the chat, and later of the booking page of PILOT-B7. It runs the
// commands of staff in the transaction of its caller: orderCreate, appointmentHold and orderConfirm. Any refusal rolls
// the whole booking back.

/** What a card books: the services, the time, the place and the price that the customer saw. */
export interface OnlineBooking {
  catalogItemIds: string[];
  startsAt: Date;
  endsAt: Date;
  kind: "ON_SITE" | "ON_PREMISES";
  locationId: string;
  employeeId: string;
  /** The held visit of the card, or null when the time is held now. */
  appointmentId: string | null;
  conversationId: string | null;
  address: Record<string, unknown> | null;
  /** The total the customer saw, in minor units: a booking at another price is refused. */
  total: bigint;
  customer: { verifiedCustomerId: string | null; name: string; phone: string; email: string | null };
}

/** The time of the card is gone: it was taken, its hold ended, or it left the opening hours. */
export const TIME_GONE: UserError = { code: "CONFLICT", reason: "time_gone", message: "This time is no longer free." };
/** The price of a service changed since the card was shown. */
export const PRICE_CHANGED: UserError = { code: "CONFLICT", reason: "price_changed", message: "The price changed since the card was shown." };

/** The value of a command run inside this one; a refusal rolls the booking back with its errors. */
function valueOf<Value>(result: CommandResult<Value>, refusal?: UserError): Value {
  if (!result.ok) throw new RefusedError(refusal ? [refusal] : result.errors);
  return result.value;
}

/**
 * Books online: the customer, the order, its visit, and the confirmation, in the caller's transaction. A verified
 * customer gets the order; otherwise a new customer is made, and a task asks the office to merge it with the customer
 * that has the same phone or email. Throws RefusedError: `time_gone`, `price_changed`, or a refusal of a command.
 * Cost: the inserts of the customer, the reads and writes of orderCreate, appointmentHold and orderConfirm, one task.
 */
export async function bookOnline(caller: CommandScope, booking: OnlineBooking): Promise<{ orderId: string; number: string; customerId: string }> {
  // The visitor acts through the same commands as staff, with the reach that booking needs and nothing else to choose.
  const scope: CommandScope = { ...caller, can: () => true };
  const customer = await customerFromChat(scope, { ...booking.customer, address: booking.address });
  if (customer.known) {
    await makeSystemTask(scope, {
      cause: `chat-booking-merge:${customer.customerId}`,
      title: { key: "tasks.system.mergeChatCustomer", values: { name: booking.customer.name } },
      subject: { type: "customer", id: customer.customerId },
    });
  }
  const { id: orderId } = valueOf(
    await createOrder.run(scope, {
      input: {
        customerId: customer.customerId,
        locationId: booking.locationId,
        addressId: customer.addressId,
        lines: booking.catalogItemIds.map((catalogItemId) => ({ catalogItemId, quantity: "1", fulfilment: "APPOINTMENT" as const })),
      },
    }),
  ) as { id: string };
  const order = await scope.tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { total: true, number: true } });
  if (order.total !== booking.total) throw new RefusedError([PRICE_CHANGED]);
  const held = await holdAppointment
    .run(scope, {
      id: booking.appointmentId,
      input: {
        orderId,
        kind: booking.kind,
        startsAt: booking.startsAt,
        endsAt: booking.endsAt,
        addressId: customer.addressId,
        locationId: booking.locationId,
        employeeIds: [booking.employeeId],
        conversationId: booking.conversationId,
      },
      version: null,
    })
    .catch((error: unknown) => {
      if (error instanceof RefusedError) throw new RefusedError([TIME_GONE]);
      throw error;
    });
  valueOf(held, TIME_GONE);
  valueOf(await confirmOrder.run(scope, { id: orderId, version: null }));
  await scope.tx.salesOrder.update({ where: { id: orderId }, data: { conversationId: booking.conversationId } });
  return { orderId, number: order.number, customerId: customer.customerId };
}
