import { executeCommand, type Command, type CommandResult } from "@/platform/commands";
import { AppError } from "@/platform/errors";
import { onceForPage, type GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { withTenant } from "@/platform/tenancy";
import { inviteMember, reinviteMember, removeMember, restoreMember, revokeInvitation, saveEmployee, setMemberRole, suspendMember } from "./commands";
import { acceptInvitation, readInvitation } from "./invitations";
import { readEmployee, readEmployees, readMe, readMembers, readMembership, readRoles, shownMe } from "./queries";

type Args = Record<string, unknown>;

/** Runs a command of a member and answers with the membership as it is now, or with the errors. */
function memberMutation(command: Command<never, { id: string }>) {
  return async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const session = allowed(context, command.permission);
    const result = (await executeCommand(command as Command<unknown, { id: string }>, session, args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
    if (!result.ok) {
      const id = typeof args.id === "string" ? args.id : null;
      const current = id && result.errors.every((error) => error.code !== "NOT_FOUND") ? await readMembership(session, id).catch(() => null) : null;
      return { membership: current, errors: result.errors };
    }
    return { membership: await readMembership(session, result.value.id), errors: [] };
  };
}

/** Resolvers of the team operations in docs/api/graphql/staff/01-mvp.graphql. */
export const teamResolvers = {
  // The shell of every page asks for `me`, and some pages again. Its fields come from the sign-in check of the request
  // (#359); the rest is read once per page load.
  me: (_parent: unknown, _args: Args, context: GraphQLContext) => {
    const session = allowed(context, "self.read");
    const load = () => onceForPage(context, `me:${session.tenantId}:${session.access?.membershipId ?? ""}`, () => readMe(session));
    const access = session.access;
    return access?.member ? shownMe(access.membershipId, access.member, load) : load();
  },
  members: (_parent: unknown, args: Args, context: GraphQLContext) => readMembers(allowed(context, "member.read"), args),
  roles: (_parent: unknown, _args: Args, context: GraphQLContext) => readRoles(allowed(context, "member.read")),
  employees: (_parent: unknown, args: Args, context: GraphQLContext) => readEmployees(allowed(context, "employee.read"), args),

  memberInvite: memberMutation(inviteMember as Command<never, { id: string }>),
  memberReinvite: memberMutation(reinviteMember as Command<never, { id: string }>),
  memberInvitationRevoke: memberMutation(revokeInvitation as Command<never, { id: string }>),
  memberRoleSet: memberMutation(setMemberRole as Command<never, { id: string }>),
  memberSuspend: memberMutation(suspendMember as Command<never, { id: string }>),
  memberRestore: memberMutation(restoreMember as Command<never, { id: string }>),
  memberRemove: memberMutation(removeMember as Command<never, { id: string }>),

  async employeeSave(_parent: unknown, args: Args, context: GraphQLContext) {
    const session = allowed(context, saveEmployee.permission);
    const result = await executeCommand(saveEmployee, session, args, { idempotencyKey: context.idempotencyKey });
    const id = result.ok ? result.value.id : ((result.current as { id?: string } | undefined)?.id ?? null);
    const employee = id ? await withTenant(session.tenantId, (tx) => readEmployee(tx, session, id)) : null;
    return { employee, errors: result.ok ? [] : result.errors };
  },
};

/** Resolvers of the account schema for invitations. */
export const invitationResolvers = {
  invitation: (_parent: unknown, args: Args) => readInvitation(String(args.token)),

  async invitationAccept(_parent: unknown, args: Args, context: GraphQLContext) {
    const userId = context.session?.actor.id;
    if (!userId) throw new AppError("UNAUTHENTICATED", "Sign in first.");
    return acceptInvitation(userId, String(args.token), context.requestId);
  },
};
