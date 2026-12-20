import { z } from "zod";
import { audit } from "@/platform/audit";
import { defineCommand, ok, refused, refusedWith, RefusedError, type CommandResult, type CommandScope } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { created, endTimers, INVITATION_EXPIRED, MEMBERSHIP, mustTransition, otherActiveOwners, startTimer, transition } from "@/platform/transitions";
import { emailProblem, normalEmail } from "@/modules/identity/rules";
import { handOverVisits } from "@/modules/schedule/commands";
import { INVITATION_DAYS, OWNER_ROLE_KEY, reachesMember, roleWithinRights } from "./rules";
import { DAY_MS } from "@/platform/time/units";

/** Leads that are still being worked on; finished ones keep their owner. */
const OPEN_LEAD_STATUSES = ["new", "contacted", "qualified"];

// Commands of members and employees: MVP-B4 in docs/milestones/mvp/backend.md. Each returns the id of its record; the
// resolver reads the record after the change, so a repeated request shows the current state.

/** The longest name and position of an employee. */
export const EMPLOYEE_TEXT_MAX = 200;

type MembershipRow = NonNullable<Awaited<ReturnType<CommandScope["tx"]["membership"]["findUnique"]>>>;

const notFound = (what: string): UserError => ({ code: "NOT_FOUND", message: `No ${what} has this id.`, field: ["id"] });
const onlyOwners: UserError = { code: "FORBIDDEN", reason: "owner_only", message: "Only an owner can make, change or remove an owner." };

/** What an employee's range needs: their login and its locations. */
const EMPLOYEE_REACH = { membership: { select: { id: true, status: true, allLocations: true, locations: { select: { locationId: true } } } } } as const;

/** An employee as reachesMember sees it: one without a login has no locations. */
function employeeReach(employee: { id: string; membership: { id: string; allLocations: boolean; locations: { locationId: string }[] } | null }) {
  const member = employee.membership;
  return { membershipId: member?.id ?? null, employeeId: employee.id, locations: member ? (member.allLocations ? ("all" as const) : member.locations.map((entry) => entry.locationId)) : null };
}

/** True if the person is an owner. The system and tests without StaffAccess count as owner. */
const actsAsOwner = (scope: CommandScope) => scope.access?.isOwner ?? true;

/** A refusal of a transition as the result of the command. */
function fromTransition(result: Awaited<ReturnType<typeof transition>>): CommandResult<never> | null {
  return result.ok ? null : refused(...result.errors);
}

/**
 * The locations a member is limited to: none means every location. Each must be an open location of the company. A
 * person who is limited to locations gives only their own: no list would give every location, and a location of
 * others is answered as unknown.
 */
async function checkedLocations(scope: CommandScope, locationIds: readonly string[] | null | undefined): Promise<string[] | UserError> {
  const ids = [...new Set(locationIds ?? [])];
  const own = scope.access?.locationIds ?? null;
  if (ids.length === 0) {
    if (own === null) return [];
    return { code: "VALIDATION", reason: "required", message: "Choose the locations of the member.", field: ["locationIds"] };
  }
  const unknown: UserError = { code: "VALIDATION", reason: "invalid", message: "A location does not exist.", field: ["locationIds"] };
  if (own !== null && ids.some((locationId) => !own.includes(locationId))) return unknown;
  const found = await scope.tx.location.count({ where: { id: { in: ids }, archivedAt: null } });
  return found === ids.length ? ids : unknown;
}

async function setLocations(scope: CommandScope, membershipId: string, locationIds: string[]): Promise<void> {
  await scope.tx.membershipLocation.deleteMany({ where: { membershipId } });
  await scope.tx.membershipLocation.createMany({
    data: locationIds.map((locationId) => ({ id: newId(), tenantId: scope.tenantId, membershipId, locationId, createdAt: scope.now, updatedAt: scope.now })),
  });
}

async function locationsOf(scope: CommandScope, membershipId: string): Promise<string[]> {
  const rows = await scope.tx.membershipLocation.findMany({ where: { membershipId }, select: { locationId: true }, orderBy: { locationId: "asc" } });
  return rows.map((row) => row.locationId);
}

/**
 * Starts the timer that ends an invitation after INVITATION_DAYS, and ends the timers of earlier invitations of the
 * member. The worker sends the email on the event.
 */
async function startInvitationTimer(scope: CommandScope, membershipId: string): Promise<void> {
  await endTimers(scope, { workflow: MEMBERSHIP, id: membershipId }, INVITATION_EXPIRED);
  await startTimer(scope, { workflow: MEMBERSHIP, id: membershipId }, INVITATION_EXPIRED, new Date(scope.now.getTime() + INVITATION_DAYS * DAY_MS));
}

/** The membership of a command by id, locked, with the owner rule, and its locations: [] for every location. */
async function memberFor(scope: CommandScope, id: string): Promise<{ membership: MembershipRow; locationIds: string[] } | UserError> {
  await scope.tx.$executeRaw`select 1 from membership where id = ${id}::uuid for update`;
  const membership = await scope.tx.membership.findUnique({ where: { id } });
  if (!membership) return notFound("member");
  const locationIds = membership.allLocations ? [] : await locationsOf(scope, membership.id);
  if (!inReach(scope, membership, locationIds)) return notFound("member");
  if (membership.isOwner && !actsAsOwner(scope)) return onlyOwners;
  return { membership, locationIds };
}

/**
 * Is the member in the caller's range of member.manage? See reachesMember: a person limited to locations reaches only
 * members whose locations are all among their own (#56, #128); a range of OWN reaches only themselves.
 */
function inReach(scope: CommandScope, membership: MembershipRow, locationIds: readonly string[]): boolean {
  return reachesMember(scopeFilter(scope, "member.manage"), { membershipId: membership.id, employeeId: null, locations: membership.allLocations ? "all" : locationIds });
}

/** inReach for a member whose locations are not read yet. Cost: one query, and only for a member limited to locations. */
async function inReachOf(scope: CommandScope, membership: MembershipRow): Promise<boolean> {
  return inReach(scope, membership, membership.allLocations ? [] : await locationsOf(scope, membership.id));
}

/**
 * The role a command gives, or the refusal. Only an owner gives the owner role, and a person limited to locations
 * gives only a role within their own rights (#128): no permission they lack, no scope wider than theirs.
 */
async function roleToGive(scope: CommandScope, roleId: string): Promise<{ id: string; isOwner: boolean } | UserError> {
  const role = await scope.tx.role.findUnique({ where: { id: roleId }, include: { permissions: { select: { permission: true, scope: true } } } });
  if (!role) return { code: "VALIDATION", reason: "invalid", message: "The role does not exist.", field: ["roleId"] };
  const isOwner = role.key === OWNER_ROLE_KEY;
  if (isOwner && !actsAsOwner(scope)) return onlyOwners;
  const access = scope.access;
  if (access && access.locationIds !== null && !roleWithinRights(access.scopes, role.permissions)) {
    return { code: "FORBIDDEN", reason: "role_beyond_rights", message: "This role has rights that you do not have.", field: ["roleId"] };
  }
  return { id: role.id, isOwner };
}

const isError = (value: unknown): value is UserError => typeof value === "object" && value !== null && "code" in value && "message" in value && !("id" in value);

const id = z.uuid();
const version = z.number().int().nullish();

/** Invites an email with a role. An email that is invited or a member gets CONFLICT; a removed member is invited again. */
export const inviteMember = defineCommand({
  name: "member.invite",
  permission: "member.manage",
  input: z.object({ email: z.string(), roleId: id, locationIds: z.array(id).nullish(), employeeId: id.nullish() }),
  async run(scope, input) {
    const { tx, tenantId, now } = scope;
    const email = normalEmail(input.email);
    const problem = emailProblem(email);
    if (problem) return refused({ code: "VALIDATION", reason: problem, message: "Enter a valid email.", field: ["email"] });
    const role = await roleToGive(scope, input.roleId);
    if (isError(role)) return refused(role);
    const { isOwner } = role;
    const locations = await checkedLocations(scope, input.locationIds);
    if (isError(locations)) return refused(locations);

    const existing = await tx.membership.findUnique({ where: { tenantId_email: { tenantId, email } } });
    // A removed member of other locations is not taken over by a person limited to their own: it answers as a member.
    if (existing && (existing.status !== "removed" || !(await inReachOf(scope, existing)))) {
      return refused({ code: "CONFLICT", reason: "already_member", message: "This email is already invited or a member.", field: ["email"] });
    }
    if (existing?.isOwner && !actsAsOwner(scope)) return refused(onlyOwners);

    if (input.employeeId) {
      // Only an employee in the person's range of employee.manage, as employeeSave would change.
      const employee = scope.can("employee.manage") ? await tx.employee.findUnique({ where: { id: input.employeeId }, include: EMPLOYEE_REACH }) : null;
      if (!employee || !reachesMember(scopeFilter(scope, "employee.manage"), employeeReach(employee))) return refused({ code: "VALIDATION", reason: "invalid", message: "The employee does not exist.", field: ["employeeId"] });
      const linkedElsewhere = employee.membership && employee.membership.id !== existing?.id && employee.membership.status !== "removed";
      if (linkedElsewhere) return refused({ code: "CONFLICT", reason: "employee_linked", message: "The employee already has a login.", field: ["employeeId"] });
    }

    const data = { roleId: role.id, isOwner, allLocations: locations.length === 0, updatedAt: now };
    let membershipId: string;
    if (existing) {
      membershipId = existing.id;
      await tx.membership.update({ where: { id: membershipId }, data: { ...data, version: { increment: 1 } } });
      // A refusal rolls the whole command back, the update above too.
      const refusal = fromTransition(await transition(scope, { workflow: MEMBERSHIP, id: membershipId }, "reinvited"));
      if (refusal) return refusal;
    } else {
      membershipId = newId();
      await tx.membership.create({ data: { id: membershipId, tenantId, email, status: MEMBERSHIP.initial, ...data, createdAt: now } });
      await created(scope, { workflow: MEMBERSHIP, id: membershipId });
    }
    await setLocations(scope, membershipId, locations);
    if (input.employeeId) {
      // A removed member may have had another employee: the invitation names the one to link now.
      await tx.employee.updateMany({ where: { membershipId, id: { not: input.employeeId } }, data: { membershipId: null, updatedAt: now } });
      await tx.employee.update({ where: { id: input.employeeId }, data: { membershipId, updatedAt: now, version: { increment: 1 } } });
    }
    await startInvitationTimer(scope, membershipId);
    await audit(scope, { action: "member.invited", entityType: "membership", entityId: membershipId, after: { email, roleId: role.id, locationIds: locations } });
    return ok({ id: membershipId });
  },
});

/**
 * Sends the invitation again with the role it names. An open invitation is withdrawn and made again, so its old link
 * stops working; a removed member is invited again with the same membership. The owner flag follows the new role and
 * does not come back from before, so a removed owner returns as owner only if an owner gives the owner role.
 */
export const reinviteMember = defineCommand({
  name: "member.reinvite",
  permission: "member.manage",
  input: z.object({ id, roleId: id, version }),
  async run(scope, input) {
    const { tx, now } = scope;
    const found = await memberFor(scope, input.id);
    if (isError(found)) return refused(found);
    const { membership } = found;
    const role = await roleToGive(scope, input.roleId);
    if (isError(role)) return refused(role);
    const { isOwner } = role;
    const ref = { workflow: MEMBERSHIP, id: membership.id };
    if (membership.status === "invited") {
      await mustTransition(scope, ref, "invitation_revoked", { version: input.version });
      await mustTransition(scope, ref, "reinvited");
    } else {
      const refusal = fromTransition(await transition(scope, ref, "reinvited", { version: input.version }));
      if (refusal) return refusal;
    }
    await tx.membership.update({ where: { id: membership.id }, data: { roleId: role.id, isOwner, updatedAt: now } });
    await startInvitationTimer(scope, membership.id);
    await audit(scope, {
      action: "member.reinvited",
      entityType: "membership",
      entityId: membership.id,
      before: { roleId: membership.roleId, isOwner: membership.isOwner },
      after: { roleId: role.id, isOwner },
    });
    return ok({ id: membership.id });
  },
});

/** Withdraws an open invitation. Its link stops working at once. */
export const revokeInvitation = defineCommand({
  name: "member.invitation_revoke",
  permission: "member.manage",
  input: z.object({ id, version }),
  async run(scope, input) {
    const found = await memberFor(scope, input.id);
    if (isError(found)) return refused(found);
    const { membership } = found;
    const refusal = fromTransition(await transition(scope, { workflow: MEMBERSHIP, id: membership.id }, "invitation_revoked", { version: input.version }));
    if (refusal) return refusal;
    await audit(scope, { action: "member.invitation_revoked", entityType: "membership", entityId: membership.id });
    return ok({ id: membership.id });
  },
});

/** Gives a member another role and locations. Only an owner touches an owner; the last owner keeps the role. */
export const setMemberRole = defineCommand({
  name: "member.role_set",
  permission: "member.manage",
  input: z.object({ id, roleId: id, locationIds: z.array(id).nullish(), version }),
  async run(scope, input) {
    const { tx, now } = scope;
    const found = await memberFor(scope, input.id);
    if (isError(found)) return refused(found);
    const { membership } = found;
    if (input.version != null && input.version !== membership.version) {
      return refused({ code: "CONFLICT", reason: "version_old", message: "The member was changed in the meantime." });
    }
    if (membership.status === "removed") return refused({ code: "INVALID_TRANSITION", message: "A removed member has no role to change." });
    const role = await roleToGive(scope, input.roleId);
    if (isError(role)) return refused(role);
    const { isOwner } = role;
    if (membership.isOwner && !isOwner && membership.status === "active") {
      const others = await otherActiveOwners(scope, membership.id);
      if (others === 0) return refused({ code: "GUARD_FAILED", reason: "last_owner", message: "The last owner keeps the owner role." });
    }
    const locations = await checkedLocations(scope, input.locationIds);
    if (isError(locations)) return refused(locations);

    const before = { roleId: membership.roleId, locationIds: found.locationIds };
    await tx.membership.update({ where: { id: membership.id }, data: { roleId: role.id, isOwner, allLocations: locations.length === 0, updatedAt: now, version: { increment: 1 } } });
    await setLocations(scope, membership.id, locations);
    await audit(scope, { action: "member.role_set", entityType: "membership", entityId: membership.id, before, after: { roleId: role.id, locationIds: locations } });
    return ok({ id: membership.id });
  },
});

/** Sends a status event of a member: suspend, restore. The workflow refuses the last owner. */
function statusCommand(name: string, event: string, action: string) {
  return defineCommand({
    name,
    permission: "member.manage",
    input: z.object({ id, reason: z.string().nullish(), version }),
    async run(scope, input) {
      const found = await memberFor(scope, input.id);
      if (isError(found)) return refused(found);
      const { membership } = found;
      const refusal = fromTransition(await transition(scope, { workflow: MEMBERSHIP, id: membership.id }, event, { version: input.version, reason: input.reason ?? null }));
      if (refusal) return refusal;
      await audit(scope, { action, entityType: "membership", entityId: membership.id, before: { status: membership.status } });
      return ok({ id: membership.id });
    },
  });
}

export const suspendMember = statusCommand("member.suspend", "access_suspended", "member.suspended");
export const restoreMember = statusCommand("member.restore", "access_restored", "member.restored");

/**
 * Removes a member. The employee stays with their past work. `reassignToId` must be another active member, who takes
 * over the open leads, the open tasks, and the open visits at times when they are free; the other visits stay.
 */
export const removeMember = defineCommand({
  name: "member.remove",
  permission: "member.manage",
  input: z.object({ id, reassignToId: id.nullish(), version }),
  async run(scope, input) {
    const found = await memberFor(scope, input.id);
    if (isError(found)) return refused(found);
    const { membership } = found;
    if (input.reassignToId) {
      // Another active member within the caller's locations: open work never goes to a member they cannot reach.
      const other = await scope.tx.membership.findUnique({ where: { id: input.reassignToId } });
      if (input.reassignToId === membership.id || other?.status !== "active" || !(await inReachOf(scope, other))) {
        return refused({ code: "VALIDATION", reason: "invalid", message: "Choose another active member.", field: ["reassignToId"] });
      }
    }
    const refusal = fromTransition(await transition(scope, { workflow: MEMBERSHIP, id: membership.id }, "member_removed", { version: input.version }));
    if (refusal) return refusal;
    let handedOver: { moved: string[]; stayed: string[] } = { moved: [], stayed: [] };
    let tasksMoved = 0;
    if (input.reassignToId) {
      // Open leads go to the one who takes over; open visits too, where that person is free then (MVP-B6, B7, I3).
      await scope.tx.lead.updateMany({ where: { ownerMembershipId: membership.id, status: { in: OPEN_LEAD_STATUSES } }, data: { ownerMembershipId: input.reassignToId, updatedAt: scope.now } });
      const from = await scope.tx.employee.findFirst({ where: { membershipId: membership.id }, select: { id: true } });
      const to = await scope.tx.employee.findFirst({ where: { membershipId: input.reassignToId }, select: { id: true } });
      if (from && to) handedOver = await handOverVisits(scope, from.id, to.id);
      // Open tasks too (PILOT-B10); finished ones stay with their person.
      tasksMoved = (
        await scope.tx.task.updateMany({
          where: { assigneeMembershipId: membership.id, doneAt: null },
          data: { assigneeMembershipId: input.reassignToId, updatedAt: scope.now, version: { increment: 1 } },
        })
      ).count;
    }
    await audit(scope, {
      action: "member.removed",
      entityType: "membership",
      entityId: membership.id,
      before: { status: membership.status },
      after: { reassignToId: input.reassignToId ?? null, visitsMoved: handedOver.moved, visitsStayed: handedOver.stayed, tasksMoved },
    });
    return ok({ id: membership.id });
  },
});

const day = z.iso.date().nullish();
const employeeInput = z.object({
  fullName: z
    .string()
    .trim()
    .max(EMPLOYEE_TEXT_MAX, { message: "The name is too long." })
    .refine((value) => value.length > 0, { message: "Enter the name.", params: { reason: "required" } }),
  position: z.string().trim().max(EMPLOYEE_TEXT_MAX, { message: "The position is too long." }).nullish(),
  hiredOn: day,
  leftOn: day,
});

const dateOf = (value: string | null | undefined) => (value == null ? value : new Date(`${value}T00:00:00Z`));

/** Adds an employee, or changes one in the range of employee.manage. Only the given fields change. */
export const saveEmployee = defineCommand({
  name: "employee.save",
  permission: "employee.manage",
  input: z.object({ id: id.nullish(), input: employeeInput, version }),
  async run(scope, { id: employeeId, input, version: seen }) {
    const { tx, tenantId, now } = scope;
    const fields = {
      fullName: input.fullName,
      ...(input.position !== undefined ? { position: input.position || null } : {}),
      ...(input.hiredOn !== undefined ? { hiredOn: dateOf(input.hiredOn) } : {}),
      ...(input.leftOn !== undefined ? { leftOn: dateOf(input.leftOn) } : {}),
    };
    if (!employeeId) {
      checkDates(fields.hiredOn ?? null, fields.leftOn ?? null);
      const created = await tx.employee.create({ data: { id: newId(), tenantId, ...fields, createdAt: now, updatedAt: now } });
      return ok({ id: created.id });
    }
    const current = await tx.employee.findUnique({ where: { id: employeeId }, include: EMPLOYEE_REACH });
    if (!current || !reachesMember(scopeFilter(scope, "employee.manage"), employeeReach(current))) return refused(notFound("employee"));
    if (seen != null && seen !== current.version) {
      return refusedWith({ id: current.id }, { code: "CONFLICT", reason: "version_old", message: "The employee was changed in the meantime." });
    }
    checkDates(fields.hiredOn === undefined ? current.hiredOn : fields.hiredOn, fields.leftOn === undefined ? current.leftOn : fields.leftOn);
    await tx.employee.update({ where: { id: employeeId }, data: { ...fields, updatedAt: now, version: { increment: 1 } } });
    return ok({ id: employeeId });
  },
});

function checkDates(hiredOn: Date | null, leftOn: Date | null): void {
  if (hiredOn && leftOn && leftOn < hiredOn) {
    throw new RefusedError([{ code: "VALIDATION", reason: "before_hired", message: "The last day is before the first.", field: ["input", "leftOn"] }]);
  }
}
