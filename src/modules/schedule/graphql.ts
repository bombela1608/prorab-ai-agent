import type { GraphQLResolveInfo } from "graphql";
import { executeCommand, type Command, type CommandResult } from "@/platform/commands";
import type { GraphQLContext } from "@/platform/graphql/context";
import { asksOnlyCount } from "@/platform/graphql/resolvers";
import { allowed } from "@/platform/graphql/session";
import { withTenant } from "@/platform/tenancy";
import {
  arriveAppointment,
  cancelAppointment,
  confirmAppointment,
  customerAbsentAppointment,
  deleteTimeOff,
  departAppointment,
  finishAppointment,
  holdAppointment,
  reassignAppointment,
  rescheduleAppointment,
  returnNeededAppointment,
  saveTimeOff,
  startAppointment,
} from "./commands";
import { readAppointment, readAppointments, readSlots, readTimeOff, timeOffOf } from "./queries";

type Args = Record<string, unknown>;
type AnyCommand = Command<unknown, { id: string }>;

/** Runs a command of a visit and answers with the visit as it is now, or the errors with the current visit. */
function visitMutation(command: AnyCommand) {
  return async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const session = allowed(context, command.permission);
    const result = (await executeCommand(command, session, args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
    const read = (id: string) => readAppointment(allowed(context, "schedule.read"), id).catch(() => null);
    if (result.ok) return { appointment: await read(result.value.id), errors: [] };
    const id = (result.current as { id?: string } | undefined)?.id;
    return { appointment: id ? await read(id) : null, errors: result.errors };
  };
}

/** Time off by id in the shape of the schema. */
async function oneTimeOff(context: GraphQLContext, id: string) {
  const session = allowed(context, "shift.manage");
  return withTenant(session.tenantId, async (tx) => {
    const row = await tx.timeOff.findFirst({ where: { id } });
    return row ? (await timeOffOf(tx, session, [row]))[0] : null;
  });
}

/** Resolvers of the visit and time off operations in docs/api/graphql/staff/01-mvp.graphql. */
export const scheduleResolvers = {
  appointments: (_parent: unknown, args: Args, context: GraphQLContext, info?: GraphQLResolveInfo) =>
    readAppointments(allowed(context, "schedule.read"), args, { countOnly: asksOnlyCount(info) }),
  appointment: (_parent: unknown, args: Args, context: GraphQLContext) => readAppointment(allowed(context, "schedule.read"), String(args.id)),
  slots: (_parent: unknown, args: Args, context: GraphQLContext) => readSlots(allowed(context, "schedule.read"), args),
  timeOff: (_parent: unknown, args: Args, context: GraphQLContext) => readTimeOff(allowed(context, "schedule.read"), args),
  appointmentHold: visitMutation(holdAppointment as AnyCommand),
  appointmentConfirm: visitMutation(confirmAppointment as AnyCommand),
  appointmentReschedule: visitMutation(rescheduleAppointment as AnyCommand),
  appointmentReassign: visitMutation(reassignAppointment as AnyCommand),
  appointmentCancel: visitMutation(cancelAppointment as AnyCommand),
  appointmentDepart: visitMutation(departAppointment as AnyCommand),
  appointmentArrive: visitMutation(arriveAppointment as AnyCommand),
  appointmentStart: visitMutation(startAppointment as AnyCommand),
  appointmentFinish: visitMutation(finishAppointment as AnyCommand),
  appointmentReturnNeeded: visitMutation(returnNeededAppointment as AnyCommand),
  appointmentCustomerAbsent: visitMutation(customerAbsentAppointment as AnyCommand),
  timeOffSave: async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const session = allowed(context, "shift.manage");
    const result = (await executeCommand(saveTimeOff as AnyCommand, session, args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
    if (result.ok) return { timeOff: await oneTimeOff(context, result.value.id), errors: [] };
    const id = (result.current as { id?: string } | undefined)?.id;
    return { timeOff: id ? await oneTimeOff(context, id) : null, errors: result.errors };
  },
  timeOffDelete: async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const session = allowed(context, "shift.manage");
    const result = (await executeCommand(deleteTimeOff as AnyCommand, session, args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
    return result.ok ? { deletedId: result.value.id, errors: [] } : { deletedId: null, errors: result.errors };
  },
};
