import type { GraphQLResolveInfo } from "graphql";
import { executeCommand, type Command, type CommandResult } from "@/platform/commands";
import { batched, type GraphQLContext } from "@/platform/graphql/context";
import { asksOnlyCount } from "@/platform/graphql/resolvers";
import { allowed } from "@/platform/graphql/session";
import { withTenant } from "@/platform/tenancy";
import { readEmployee } from "@/modules/team";
import { deleteShift, readShift, readShifts, saveShift } from "./shifts";
import { readSkill, readSkills, saveSkill, setEmployeeSkills, skillsOfEmployees } from "./skills";
import { readServiceArea, readServiceAreas, saveServiceArea } from "./areas";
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
  shifts: (_parent: unknown, args: Args, context: GraphQLContext) => readShifts(allowed(context, "schedule.read"), args),
  shiftSave: async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const { id, errors } = await run(saveShift as AnyCommand, context, args);
    return { shift: id ? await readShift(allowed(context, "shift.manage"), id) : null, errors };
  },
  shiftDelete: async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const session = allowed(context, "shift.manage");
    const result = (await executeCommand(deleteShift as AnyCommand, session, args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
    return result.ok ? { deletedId: result.value.id, errors: [] } : { deletedId: null, errors: result.errors };
  },
  skills: (_parent: unknown, _args: Args, context: GraphQLContext) => readSkills(allowed(context, "catalog.read")),
  skillSave: async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const { id, errors } = await run(saveSkill as AnyCommand, context, args);
    return { skill: id ? await readSkill(allowed(context, "catalog.manage"), id) : null, errors };
  },
  employeeSkillsSet: async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const session = allowed(context, "employee.manage");
    const { id, errors } = await run(setEmployeeSkills as AnyCommand, context, args);
    return { employee: id ? await withTenant(session.tenantId, (tx) => readEmployee(tx, session, id)) : null, errors };
  },
  serviceAreas: (_parent: unknown, _args: Args, context: GraphQLContext) => readServiceAreas(allowed(context, "catalog.read")),
  serviceAreaSave: async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const { id, errors } = await run(saveServiceArea as AnyCommand, context, args);
    return { serviceArea: id ? await readServiceArea(allowed(context, "catalog.manage"), id) : null, errors };
  },
  /** Employee.skills: the skills of all employees of one answer are read together, once. */
  employeeSkills: async (parent: { id: string }, _args: Args, context: GraphQLContext) => {
    const session = allowed(context, "self.read");
    return (await batched(context, "Employee.skills", parent.id, (ids) => skillsOfEmployees(session.tenantId, ids))) ?? [];
  },
};

/** Runs a command; the id of its record, or of the current one of a refusal, with the errors. */
async function run(command: AnyCommand, context: GraphQLContext, args: Args) {
  const session = allowed(context, command.permission);
  const result = (await executeCommand(command, session, args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
  if (result.ok) return { id: result.value.id, errors: [] };
  return { id: (result.current as { id?: string } | undefined)?.id ?? null, errors: result.errors };
}
