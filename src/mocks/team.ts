import type { GraphQLFieldResolver } from "graphql";
import { INVITATION_DAYS, MEMBER_EVENTS, reachesMember } from "@/modules/team/rules";
import { emailProblem, normalEmail } from "@/modules/identity/rules";
import { AppError } from "@/platform/errors";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { newId } from "@/platform/ids";
import type { ScopeFilter } from "@/platform/permissions";
import { authState, loginByEmail, mockEndInvitations, mockOpenInvitation, mockSendInvitation, type MockLogin } from "./auth";
import { MOCK_NOW, type MockTenant } from "./fixtures";
import { mockRoles, type RoleName } from "./roles";
import type { MockRecord, Store } from "./store";
import { DAY_MS } from "@/platform/time/units";

// The mock of the team of MVP-F4: members, roles, invitations and their links. It keeps the rules of MVP-B4 that the
// pages show: one membership per email, the last owner, changes of owners only by an owner, and an invitation that
// only its own email can accept.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

/** What the team mock takes from api.ts, so the two files do not import each other. */
export interface TeamDeps {
  storeOf: (tenantId: string) => Store;
  tenantOf: (tenantId: string) => MockTenant;
  connection: (typename: string, records: MockRecord[], args: Args) => unknown;
  roleNode: (name: RoleName) => Record<string, unknown>;
  /** The role of the signed-in person in the company of the context. */
  roleOf: (context: GraphQLContext) => RoleName;
  /** The signed-in login of an account operation. */
  loginOf: (context: GraphQLContext) => MockLogin;
  /** The range of a permission for the signed-in person, as `scopeFilter` on the server. Missing: every member. */
  filterOf?: (context: GraphQLContext, permission: string) => ScopeFilter;
}

const OWNER: RoleName = "Owner";

const error = (code: string, reason: string | null, message: string, field: string[] | null = null, details: Record<string, unknown> | null = null) => ({
  __typename: "UserError",
  code,
  reason,
  message,
  field,
  details,
});

const nowIso = () => new Date().toISOString();
const invitationEnd = () => new Date(Date.now() + INVITATION_DAYS * DAY_MS).toISOString();
const roleName = (record: MockRecord) => (record.role as { name: RoleName }).name;
const status = (record: MockRecord) => String(record.status);

/** The memberships of a company. Alpha's come from its employees; a login's membership is added when it is missing. */
export function membersOf(deps: TeamDeps, tenantId: string): MockRecord[] {
  const store = deps.storeOf(tenantId);
  const members = store.singleton("team:members", () => {
    const list: MockRecord[] = [];
    for (const employee of store.all("Employee")) {
      const membership = employee.membership as MockRecord | null;
      if (!membership) continue;
      membership.employee = employee;
      membership.invitationExpiresAt = membership.status === "INVITED" ? new Date(Date.parse(MOCK_NOW) + INVITATION_DAYS * DAY_MS).toISOString() : null;
      membership.lastSeenAt = membership.status === "ACTIVE" ? MOCK_NOW : null;
      list.push(membership);
    }
    return list;
  }) as MockRecord[];
  for (const login of authState().logins.values()) {
    const entry = login.memberships.find((candidate) => candidate.tenantId === tenantId);
    if (!entry || members.some((member) => member.email === login.email)) continue;
    members.push({
      __typename: "Membership",
      id: newId(),
      createdAt: login.createdAt,
      updatedAt: login.updatedAt,
      version: 1,
      status: "ACTIVE",
      name: login.fullName,
      email: login.email,
      role: deps.roleNode(entry.role),
      locations: [],
      employee: null,
      lastSeenAt: nowIso(),
      invitationExpiresAt: null,
    });
  }
  return members;
}

/** The locations of a member for `reachesMember`: "all" when the member is not limited to locations. */
const reachOf = (record: MockRecord) => {
  const locations = ((record.locations as { id: string }[] | null) ?? []).map((location) => location.id);
  return { membershipId: String(record.id), employeeId: null, locations: locations.length > 0 ? locations : ("all" as const) };
};

/**
 * Does a member show in the range of member.read, as `membersInRange` on the server (#128)? A range of OWN shows only
 * the person themselves; a person limited to locations sees members of every location and those sharing one of theirs.
 */
function seen(filter: ScopeFilter | null, record: MockRecord): boolean {
  if (!filter) return true;
  if (filter.scope === "OWN" && filter.membershipId !== record.id) return false;
  const { locations } = reachOf(record);
  return filter.locationIds === null || locations === "all" || locations.some((id) => filter.locationIds!.includes(id));
}

/** Keeps the login of a membership in step, so a suspended or removed person loses access with the next request. */
function syncLogin(tenantId: string, record: MockRecord): void {
  const login = loginByEmail(String(record.email));
  if (!login) return;
  login.memberships = login.memberships.filter((entry) => entry.tenantId !== tenantId);
  if (status(record) === "ACTIVE") login.memberships.push({ tenantId, role: roleName(record) });
}

/** CONFLICT when the page saw an older version of the member, as the server answers. */
const stale = (record: MockRecord, args: Args) =>
  typeof args.version === "number" && args.version !== record.version ? [error("CONFLICT", "version_old", "The member was changed in the meantime.")] : null;

const isLastOwner = (members: MockRecord[], record: MockRecord) =>
  roleName(record) === OWNER && status(record) === "ACTIVE" && !members.some((other) => other !== record && roleName(other) === OWNER && status(other) === "ACTIVE");

/** The team resolvers of the staff schema and the invitation resolvers of the account schema. */
export function teamResolvers(deps: TeamDeps): { Query: Record<string, Resolver>; Mutation: Record<string, Resolver>; Account: { Query: Record<string, Resolver>; Mutation: Record<string, Resolver> }; eventsOf: (record: MockRecord, context: GraphQLContext) => string[] } {
  /** Within the range of member.manage, as `reachesMember` on the server. */
  const reaches = (context: GraphQLContext, record: MockRecord) => !deps.filterOf || reachesMember(deps.filterOf(context, "member.manage"), reachOf(record));

  /** A membership as the schema shows it: with the events that the person may send, as `mayChange` on the server. */
  function eventsOf(record: MockRecord, context: GraphQLContext): string[] {
    const may = context.session?.can("member.manage") && (roleName(record) !== OWNER || deps.roleOf(context) === OWNER) && reaches(context, record);
    return may ? [...(MEMBER_EVENTS[status(record).toLowerCase()] ?? [])] : [];
  }

  const view = (record: MockRecord, context: GraphQLContext): MockRecord => ({ ...record, allowedEvents: eventsOf(record, context) });

  const payload = (record: MockRecord | null, context: GraphQLContext, errors: unknown[] = []) => ({ membership: record && view(record, context), errors });

  /** The member of a change, with the owner rule. */
  function target(context: GraphQLContext, id: unknown): { session: ReturnType<typeof allowed>; members: MockRecord[]; record: MockRecord | null; refusal: unknown[] | null } {
    const session = allowed(context, "member.manage");
    const members = membersOf(deps, session.tenantId);
    const record = members.find((member) => member.id === id) ?? null;
    if (!record || !reaches(context, record)) return { session, members, record: null, refusal: [error("NOT_FOUND", null, "No member has this id.", ["id"])] };
    if (roleName(record) === OWNER && deps.roleOf(context) !== OWNER) {
      return { session, members, record, refusal: [error("FORBIDDEN", "owner_only", "Only an owner can make, change or remove an owner.")] };
    }
    return { session, members, record, refusal: null };
  }

  function locationsOf(tenantId: string, ids: unknown): MockRecord[] | null {
    const wanted = [...new Set((ids as string[] | null | undefined) ?? [])];
    const all = deps.storeOf(tenantId).all("Location").filter((location) => !location.archivedAt);
    const found = all.filter((location) => wanted.includes(location.id));
    return found.length === wanted.length ? found : null;
  }

  const roleById = (id: unknown) => mockRoles().find((role) => role.id === id) ?? null;

  function change(record: MockRecord, fields: Record<string, unknown>): void {
    Object.assign(record, fields, { updatedAt: nowIso(), version: Number(record.version) + 1 });
  }

  function invite(tenantId: string, record: MockRecord): void {
    change(record, { status: "INVITED", invitationExpiresAt: invitationEnd() });
    mockSendInvitation({ tenantId, membershipId: record.id, email: String(record.email) });
  }

  /** A status event: the rows of the membership workflow that a person sends. */
  function statusChange(event: "access_suspended" | "access_restored" | "member_removed"): Resolver {
    const rows = { access_suspended: { from: ["ACTIVE"], to: "SUSPENDED" }, access_restored: { from: ["SUSPENDED"], to: "ACTIVE" }, member_removed: { from: ["ACTIVE", "SUSPENDED"], to: "REMOVED" } };
    return (_parent, args, context) => {
      const { session, members, record, refusal } = target(context, args.id);
      if (refusal || !record) return payload(record, context, refusal ?? []);
      const conflict = stale(record, args);
      if (conflict) return payload(record, context, conflict);
      const row = rows[event];
      if (!row.from.includes(status(record))) return payload(record, context, [error("INVALID_TRANSITION", null, `The event ${event} is not allowed now.`)]);
      if (event !== "access_restored" && isLastOwner(members, record)) return payload(record, context, [error("GUARD_FAILED", "last_owner", "The last owner cannot leave the company.")]);
      if (event === "member_removed" && args.reassignToId) {
        const other = members.find((member) => member.id === args.reassignToId);
        if (!other || other === record || status(other) !== "ACTIVE") return payload(record, context, [error("VALIDATION", "invalid", "Choose another active member.", ["reassignToId"])]);
      }
      change(record, { status: row.to, lastSeenAt: record.lastSeenAt });
      syncLogin(session.tenantId, record);
      return payload(record, context);
    };
  }

  return {
    eventsOf,
    Query: {
      members: (_parent, args, context) => {
        const session = allowed(context, "member.read");
        const filter = deps.filterOf?.(context, "member.read") ?? null;
        const search = typeof args.search === "string" ? args.search.trim().toLowerCase() : "";
        const list = membersOf(deps, session.tenantId).filter(
          (record) =>
            seen(filter, record) &&
            (args.status ? status(record) === args.status : status(record) !== "REMOVED") &&
            (!search || String(record.name).toLowerCase().includes(search) || String(record.email).includes(search)),
        );
        return deps.connection("MembershipConnection", list.map((record) => view(record, context)), args);
      },
      roles: (_parent, _args, context) => {
        allowed(context, "member.read");
        return mockRoles().map((role) => deps.roleNode(role.name as RoleName));
      },
    },
    Mutation: {
      memberInvite: (_parent, args, context) => {
        const session = allowed(context, "member.manage");
        const email = normalEmail(args.email);
        const problem = emailProblem(email);
        if (problem) return payload(null, context, [error("VALIDATION", problem, "Enter a valid email.", ["email"])]);
        const role = roleById(args.roleId);
        if (!role) return payload(null, context, [error("VALIDATION", "invalid", "The role does not exist.", ["roleId"])]);
        if (role.name === OWNER && deps.roleOf(context) !== OWNER) return payload(null, context, [error("FORBIDDEN", "owner_only", "Only an owner can make, change or remove an owner.")]);
        const locations = locationsOf(session.tenantId, args.locationIds);
        if (!locations) return payload(null, context, [error("VALIDATION", "invalid", "A location does not exist.", ["locationIds"])]);
        const members = membersOf(deps, session.tenantId);
        const existing = members.find((member) => member.email === email);
        if (existing && status(existing) !== "REMOVED") {
          return payload(null, context, [error("CONFLICT", "already_member", "This email is already invited or a member.", ["email"])]);
        }
        // A removed owner comes back only through an owner, as the server answers.
        if (existing && roleName(existing) === OWNER && deps.roleOf(context) !== OWNER) {
          return payload(null, context, [error("FORBIDDEN", "owner_only", "Only an owner can make, change or remove an owner.")]);
        }
        const store = deps.storeOf(session.tenantId);
        const employee = args.employeeId ? store.get("Employee", String(args.employeeId)) : null;
        if (args.employeeId && !employee) return payload(null, context, [error("VALIDATION", "invalid", "The employee does not exist.", ["employeeId"])]);
        const linked = employee?.membership as MockRecord | null | undefined;
        if (linked && linked !== existing && status(linked) !== "REMOVED") return payload(null, context, [error("CONFLICT", "employee_linked", "The employee already has a login.", ["employeeId"])]);

        const now = nowIso();
        const record: MockRecord = existing ?? { __typename: "Membership", id: newId(), createdAt: now, updatedAt: now, version: 0, email, lastSeenAt: null, employee: null };
        Object.assign(record, { role: deps.roleNode(role.name as RoleName), locations, name: employee?.fullName ?? (record.employee as MockRecord | null)?.fullName ?? email });
        if (employee) {
          record.employee = employee;
          employee.membership = record;
        }
        if (!existing) members.push(record);
        invite(session.tenantId, record);
        return payload(record, context);
      },
      memberReinvite: (_parent, args, context) => {
        const { session, record, refusal } = target(context, args.id);
        if (refusal || !record) return payload(record, context, refusal ?? []);
        const conflict = stale(record, args);
        if (conflict) return payload(record, context, conflict);
        if (status(record) !== "INVITED" && status(record) !== "REMOVED") return payload(record, context, [error("INVALID_TRANSITION", null, "Only an open or ended invitation can be sent again.")]);
        const role = roleById(args.roleId);
        if (!role) return payload(record, context, [error("VALIDATION", "invalid", "The role does not exist.", ["roleId"])]);
        if (role.name === OWNER && deps.roleOf(context) !== OWNER) return payload(record, context, [error("FORBIDDEN", "owner_only", "Only an owner can make, change or remove an owner.")]);
        // The role is set with the invitation, so the member changes once.
        record.role = deps.roleNode(role.name as RoleName);
        invite(session.tenantId, record);
        return payload(record, context);
      },
      memberInvitationRevoke: (_parent, args, context) => {
        const { record, refusal } = target(context, args.id);
        if (refusal || !record) return payload(record, context, refusal ?? []);
        const conflict = stale(record, args);
        if (conflict) return payload(record, context, conflict);
        if (status(record) !== "INVITED") return payload(record, context, [error("INVALID_TRANSITION", null, "Only an open invitation can be withdrawn.")]);
        mockEndInvitations(record.id);
        change(record, { status: "REMOVED", invitationExpiresAt: null });
        return payload(record, context);
      },
      memberRoleSet: (_parent, args, context) => {
        const { session, members, record, refusal } = target(context, args.id);
        if (refusal || !record) return payload(record, context, refusal ?? []);
        const conflict = stale(record, args);
        if (conflict) return payload(record, context, conflict);
        if (status(record) === "REMOVED") return payload(record, context, [error("INVALID_TRANSITION", null, "A removed member has no role to change.")]);
        const role = roleById(args.roleId);
        if (!role) return payload(record, context, [error("VALIDATION", "invalid", "The role does not exist.", ["roleId"])]);
        if (role.name === OWNER && deps.roleOf(context) !== OWNER) return payload(record, context, [error("FORBIDDEN", "owner_only", "Only an owner can make, change or remove an owner.")]);
        if (role.name !== OWNER && isLastOwner(members, record)) return payload(record, context, [error("GUARD_FAILED", "last_owner", "The last owner keeps the owner role.")]);
        const locations = locationsOf(session.tenantId, args.locationIds);
        if (!locations) return payload(record, context, [error("VALIDATION", "invalid", "A location does not exist.", ["locationIds"])]);
        change(record, { role: deps.roleNode(role.name as RoleName), locations });
        syncLogin(session.tenantId, record);
        return payload(record, context);
      },
      memberSuspend: statusChange("access_suspended"),
      memberRestore: statusChange("access_restored"),
      memberRemove: statusChange("member_removed"),
    },
    Account: {
      Query: {
        invitation: (_parent, args) => {
          const invitation = mockOpenInvitation(String(args.token));
          const record = invitation && membersOf(deps, invitation.tenantId).find((member) => member.id === invitation.membershipId && status(member) === "INVITED");
          if (!invitation || !record) return null;
          return { tenantName: deps.tenantOf(invitation.tenantId).legalName, roleName: roleName(record), email: invitation.email, expiresAt: new Date(invitation.expiresAt).toISOString() };
        },
      },
      Mutation: {
        invitationAccept: (_parent, args, context) => {
          if (!context.session) throw new AppError("UNAUTHENTICATED", "Sign in first.");
          const login = deps.loginOf(context);
          const invitation = mockOpenInvitation(String(args.token));
          const record = invitation && membersOf(deps, invitation.tenantId).find((member) => member.id === invitation.membershipId && status(member) === "INVITED");
          const refuse = (code: string, reason: string, message: string) => ({ accountMembership: null, errors: [error(code, reason, message, ["token"])] });
          if (!invitation || !record) return refuse("NOT_FOUND", "link_invalid", "The invitation no longer works.");
          if (!login.verified) return refuse("FORBIDDEN", "email_unverified", "Confirm your email first.");
          if (login.email !== invitation.email) return refuse("FORBIDDEN", "other_email", "The invitation is for another email.");
          invitation.used = true;
          change(record, { status: "ACTIVE", invitationExpiresAt: null, lastSeenAt: nowIso(), name: (record.employee as MockRecord | null)?.fullName ?? login.fullName });
          if (!record.employee) {
            const store = deps.storeOf(invitation.tenantId);
            const now = nowIso();
            record.employee = store.put({ __typename: "Employee", id: newId(), createdAt: now, updatedAt: now, version: 1, fullName: login.fullName, position: null, hiredOn: null, leftOn: null, membership: record });
          }
          syncLogin(invitation.tenantId, record);
          const tenant = deps.tenantOf(invitation.tenantId);
          return { accountMembership: { id: record.id, tenantSlug: tenant.slug, tenantName: tenant.legalName, roleName: roleName(record), status: "ACTIVE" }, errors: [] };
        },
      },
    },
  };
}
