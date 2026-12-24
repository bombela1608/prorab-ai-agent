import type { GraphQLResolveInfo } from "graphql";
import { asksOnlyCount } from "@/platform/graphql/resolvers";
import { executeCommand, type Command, type CommandResult } from "@/platform/commands";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { cancelOrder, confirmOrder, createOrder, customerCancelOrder, declineOrder, holdOrder, releaseOrder, reworkOrder, updateOrder } from "./commands";
import { readOrder, readOrders } from "./queries";

type Args = Record<string, unknown>;
type AnyCommand = Command<unknown, { id: string }>;

/** Runs a command of an order and answers with the order as it is now, or the errors with the current order. */
function orderMutation(command: AnyCommand, argsOf: (args: Args) => Args = (args) => args) {
  return async (_parent: unknown, given: Args, context: GraphQLContext) => {
    const args = argsOf(given);
    const session = allowed(context, command.permission);
    const result = (await executeCommand(command, session, args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
    // The change is saved already: a person who may change but not read orders gets no order, never an error, which
    // would look like a failure and could make them create the order twice. Other failures of the read stay failures.
    const read = (id: string) => (session.can("order.read") ? readOrder(allowed(context, "order.read"), id) : null);
    if (result.ok) return { salesOrder: await read(result.value.id), errors: [] };
    const id = (result.current as { id?: string } | undefined)?.id;
    return { salesOrder: id ? await read(id) : null, errors: result.errors };
  };
}

/** Resolvers of the order operations in docs/api/graphql/staff/01-mvp.graphql; hold and rework are PILOT-B6. */
export const orderResolvers = {
  orders: (_parent: unknown, args: Args, context: GraphQLContext, info?: GraphQLResolveInfo) => readOrders(allowed(context, "order.read"), args, { countOnly: asksOnlyCount(info) }),
  order: (_parent: unknown, args: Args, context: GraphQLContext) => readOrder(allowed(context, "order.read"), String(args.id)),
  orderCreate: orderMutation(createOrder as AnyCommand),
  orderUpdate: orderMutation(updateOrder as AnyCommand),
  orderConfirm: orderMutation(confirmOrder as AnyCommand),
  orderDecline: orderMutation(declineOrder as AnyCommand),
  orderCancel: orderMutation(cancelOrder as AnyCommand),
  orderCustomerCancel: orderMutation(customerCancelOrder as AnyCommand),
  // The enum HoldReason names the values of sales_order.hold_reason in capitals.
  orderHold: orderMutation(holdOrder as AnyCommand, (args) => ({ ...args, reason: String(args.reason).toLowerCase() })),
  orderRelease: orderMutation(releaseOrder as AnyCommand),
  orderRework: orderMutation(reworkOrder as AnyCommand),
};
