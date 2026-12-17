import { addResolversToSchema } from "@graphql-tools/schema";
import {
  getNamedType,
  isListType,
  isNonNullType,
  isObjectType,
  type GraphQLField,
  type GraphQLFieldResolver,
  type GraphQLObjectType,
  type GraphQLSchema,
} from "graphql";
import type { RequestContext } from "@/platform/context";
import { AppError, type TopLevelCode } from "@/platform/errors";
import { accountSchema } from "@/platform/graphql/account/schema";
import type { GraphQLContext } from "@/platform/graphql/context";
import { notBuilt } from "@/platform/graphql/resolvers";
import { allowed } from "@/platform/graphql/session";
import { staffSchema } from "@/platform/graphql/staff/schema";
import { newId } from "@/platform/ids";
import { alphaEmployees, MOCK_ACCOUNT, MOCK_NOW, roleByName, TENANTS, type MockEmployee, type MockTenant } from "./fixtures";
import { isNodeType } from "./generate";
import { REAL_OPERATIONS } from "./real-operations";
import { ROLE_NAMES, type RoleName } from "./roles";
import { allowedEvents, applyInput, Catalog, directivesOf, payloadRecord, Store, transitionTo, type MockRecord } from "./store";

// The mock API of MVP-I1: every operation of the staff schema answers without a database, from example records of
// the company alpha. It has no business rules: it checks types, permissions, versions and the MVP transitions only.
// See docs/milestones/mvp/integration.md#mvp-i1-one-contract.

/** Name of the cookie that holds the role of the mock session. /mock/sign-in sets it. */
export const MOCK_ROLE_COOKIE = "mock_role";

/** Header that asks the mock for an error, such as `CONFLICT/version_old` or `UNAUTHENTICATED`. */
export const MOCK_ERROR_HEADER = "X-Mock-Error";

/** True with MOCK_API=1. A production build never uses the mock. */
export function mockEnabled(): boolean {
  return process.env.MOCK_API === "1" && process.env.NODE_ENV !== "production";
}

export function isRoleName(value: string | undefined): value is RoleName {
  return ROLE_NAMES.includes(value as RoleName);
}

const catalog = new Catalog(staffSchema);

// Changes stay in memory until a restart. Next loads route handlers and pages as separate copies of this module,
// so the records live on globalThis, where both copies find the same ones.
interface MockState {
  stores: Map<string, Store>;
}

const holder = globalThis as typeof globalThis & { __prorabMock?: MockState };

/** The records of a company: alpha has examples of every type, beta starts empty. */
export function storeOf(tenantId: string): Store {
  holder.__prorabMock ??= { stores: new Map() };
  const { stores } = holder.__prorabMock;
  if (!stores.has(tenantId)) {
    const alpha = tenantId === TENANTS[0].id;
    stores.set(tenantId, new Store(catalog, alpha, { Employee: alpha ? alphaEmployees().map(employeeRecord) : [] }));
  }
  return stores.get(tenantId)!;
}

/** Brings back the example records. Tests call it between cases. */
export function resetMock(): void {
  holder.__prorabMock = undefined;
}

type MockSession = RequestContext & { role: RoleName };

function tenantOf(context: RequestContext): MockTenant {
  return TENANTS.find((tenant) => tenant.id === context.tenantId)!;
}

/** The role of the person in a company: the chosen role in alpha, Owner in beta. */
function roleIn(tenant: MockTenant, role: RoleName): RoleName {
  return tenant.slug === "alpha" ? role : "Owner";
}

const memberIdOf = (tenant: MockTenant, role: RoleName) => `${tenant.id.slice(0, -4)}${(ROLE_NAMES.indexOf(role) + 1).toString().padStart(4, "f")}`;

/** The mock session of a company for a role, or null if the company is unknown. */
export function mockSession(slug: string, role: RoleName, requestId: string = newId()): MockSession | null {
  const tenant = TENANTS.find((candidate) => candidate.slug === slug);
  if (!tenant) return null;
  const own = roleIn(tenant, role);
  const permissions = new Set(roleByName(own).permissions.map((entry) => entry.permission));
  return {
    tenantId: tenant.id,
    actor: { type: "member", id: memberIdOf(tenant, own) },
    requestId,
    now: new Date(),
    can: (permission) => permissions.has(permission),
    role: own,
  };
}

function roleOfCookie(request: Request): RoleName | null {
  const value = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim().split("="))
    .find(([name]) => name === MOCK_ROLE_COOKIE)?.[1];
  const decoded = value ? decodeURIComponent(value) : undefined;
  return isRoleName(decoded) ? decoded : null;
}

/** Finds the mock session of a request to /t/{slug}/graphql or /account/graphql. Without the cookie nobody is signed in. */
export async function mockAuthenticate(request: Request): Promise<RequestContext | null> {
  const role = roleOfCookie(request);
  if (!role) return null;
  const parts = new URL(request.url).pathname.split("/");
  return mockSession(parts[1] === "t" ? decodeURIComponent(parts[2]) : "alpha", role);
}

/** Finds the company of /t/{slug}/graphql among the mock companies. */
export async function mockCompanyOf(request: Request): Promise<string | null> {
  const slug = decodeURIComponent(new URL(request.url).pathname.split("/")[2] ?? "");
  return TENANTS.find((tenant) => tenant.slug === slug)?.id ?? null;
}

function roleNode(name: RoleName) {
  const role = roleByName(name);
  return {
    __typename: "Role",
    ...role,
    permissions: role.permissions.map((entry) => ({ __typename: "RolePermission", ...entry })),
    createdAt: MOCK_NOW,
    updatedAt: MOCK_NOW,
    version: 1,
    isSystem: true,
  };
}

/** An employee of the fixtures as a record of the store, with its login as a nested membership. */
function employeeRecord(employee: MockEmployee): MockRecord {
  const { membership, ...fields } = employee;
  return {
    __typename: "Employee",
    ...fields,
    membership: membership && {
      __typename: "Membership",
      id: `${employee.id}-m`,
      createdAt: MOCK_NOW,
      updatedAt: MOCK_NOW,
      version: 1,
      status: membership.status,
      name: employee.fullName,
      email: `${employee.fullName.split(" ")[0].toLowerCase()}@alpha.example`,
      role: roleNode(membership.role),
      locations: [],
      allowedEvents: [],
      employee: null,
      lastSeenAt: null,
    },
  };
}

/** The employee of the signed-in member, for the scope OWN. */
function ownEmployee(session: MockSession, list: MockRecord[]) {
  return list.find((employee) => {
    const membership = employee.membership as { status: string; role: { name: string } } | null;
    return membership?.status === "ACTIVE" && membership.role.name === session.role;
  });
}

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

const NAME_MAX = 200;
const MAX_PAGE = 100;

function userError(code: string, reason: string | null, message: string, field: string[] | null) {
  return { __typename: "UserError", code, reason, message, field, details: null };
}

function sessionOf(context: GraphQLContext, permission: string): MockSession {
  // `public` and `account` need no permission of a role, only a session for `account`.
  if (permission === "public" || permission === "account" || !permission) {
    if (!context.session && permission !== "public") throw new AppError("UNAUTHENTICATED", "Sign in first.");
    return context.session as MockSession;
  }
  return allowed(context, permission) as MockSession;
}

/** A page of records with the cursor after the last one, as every connection of the schema has. */
function connection(typename: string, records: MockRecord[], args: Args) {
  const first = Math.min(Math.max(Number(args.first ?? 50), 1), MAX_PAGE);
  const start = typeof args.after === "string" ? records.findIndex((record) => record.id === args.after) + 1 : 0;
  const nodes = records.slice(start, start + first);
  return { __typename: typename, nodes, pageInfo: { __typename: "PageInfo", hasNextPage: start + first < records.length, endCursor: nodes.at(-1)?.id ?? null }, totalCount: records.length };
}

/** Text search over every text field of a record, and a filter on `status` when the operation has one. */
function filtered(records: MockRecord[], args: Args): MockRecord[] {
  const search = typeof args.search === "string" ? args.search.trim().toLowerCase() : "";
  const statuses = args.status == null ? null : ([] as unknown[]).concat(args.status).map(String);
  return records.filter(
    (record) =>
      (!search || Object.values(record).some((value) => typeof value === "string" && value.toLowerCase().includes(search))) &&
      (!statuses || statuses.includes(String(record.status))),
  );
}

/** The answer of a query without its own mock: a list, a record, or a fixed example object. */
function genericQuery(field: GraphQLField<unknown, unknown>): Resolver {
  const permission = directivesOf(field).auth?.permission ?? "";
  return (_parent, args, context) => {
    const session = sessionOf(context, permission);
    const store = storeOf(session.tenantId);
    const named = getNamedType(field.type);
    const isList = isListType(isNonNullType(field.type) ? field.type.ofType : field.type);
    if (!isObjectType(named) || (isList && !isNodeType(named))) {
      return store.singleton(`${field.name}:${JSON.stringify(args)}`, () => store.generator.value(field.type, field.name, "Query", 0, 0));
    }
    const nodesField = named.getFields().nodes;
    const nodeType = nodesField ? getNamedType(nodesField.type) : null;
    if (nodesField && nodeType && isNodeType(nodeType)) return connection(named.name, filtered(store.all(nodeType.name), args), args);
    if (isNodeType(named)) {
      if (isList) return filtered(store.all(named.name), args);
      return typeof args.id === "string" ? store.get(named.name, args.id) : (store.all(named.name)[0] ?? null);
    }
    return store.singleton(`${field.name}:${JSON.stringify(args)}`, () => store.generator.object(named, 0));
  };
}

function refused(recordField: string | null, record: unknown, code: string, reason: string | null, message: string, field: string[] | null = null) {
  return { ...(recordField ? { [recordField]: record } : {}), errors: [userError(code, reason, message, field)] };
}

/** The answer of a change without its own mock: a transition, saving, archiving or deleting a record. */
function genericMutation(field: GraphQLField<unknown, unknown>): Resolver {
  const permission = directivesOf(field).auth?.permission ?? "";
  const transition = catalog.transitions.get(field.name);
  const target = payloadRecord(field);
  return (_parent, args, context) => {
    const session = sessionOf(context, permission);
    const store = storeOf(session.tenantId);
    const named = getNamedType(field.type);
    if (!target) {
      if (isObjectType(named) && named.getFields().deletedId) {
        if (typeof args.id === "string") for (const type of store.generator.nodes) store.remove(type.name, args.id);
        return { deletedId: args.id ?? null, errors: [] };
      }
      return isObjectType(named) ? { errors: [], ...store.generator.object(named, 0) } : store.generator.value(field.type, field.name, "Mutation", 0, 0);
    }
    const type: GraphQLObjectType = target.type;
    const input = { ...args, ...((args.input as Args | undefined) ?? {}) };
    delete input.input;

    let record = typeof args.id === "string" ? store.get(type.name, args.id) : null;
    if (typeof args.id === "string" && !record) return refused(target.name, null, "NOT_FOUND", null, `No ${type.name} has this id.`, ["id"]);
    if (record && typeof args.version === "number" && args.version !== record.version) {
      return refused(target.name, record, "CONFLICT", "version_old", `The ${type.name} was changed in the meantime.`);
    }

    if (transition) {
      if (!record) {
        // An operation that creates its record with the event, such as paymentRecordOffline.
        record = store.create(type, { status: catalog.machineOfType.get(type.name)!.initial.toUpperCase() });
      }
      const next = transitionTo(catalog, record, transition.event);
      if (!next) {
        return refused(target.name, record, "INVALID_TRANSITION", null, `The event ${transition.event} is not allowed in the status ${String(record.status).toLowerCase()}.`);
      }
      applyInput(store, type, record, input);
      Object.assign(record, { status: next, version: Number(record.version) + 1, updatedAt: store.now() });
      return { [target.name]: record, errors: [] };
    }

    if (!record) {
      record = store.create(type, {});
      applyInput(store, type, record, input);
      return { [target.name]: record, errors: [] };
    }
    applyInput(store, type, record, input);
    if (/Archive$/.test(field.name) && "archivedAt" in type.getFields()) record.archivedAt = store.now();
    Object.assign(record, { version: Number(record.version) + 1, updatedAt: store.now() });
    return { [target.name]: record, errors: [] };
  };
}

const staffResolvers: Record<string, Record<string, Resolver>> = {
  Query: {
    me: (_parent, _args, context) => {
      const session = allowed(context, "self.read") as MockSession;
      const tenant = tenantOf(session);
      return {
        __typename: "Membership",
        id: session.actor.id,
        createdAt: MOCK_NOW,
        updatedAt: MOCK_NOW,
        version: 1,
        name: MOCK_ACCOUNT.fullName,
        email: MOCK_ACCOUNT.email,
        status: "ACTIVE",
        role: roleNode(roleIn(tenant, session.role)),
        locations: [],
        allowedEvents: [],
        employee: null,
        lastSeenAt: MOCK_NOW,
      };
    },
    tenant: (_parent, _args, context) => ({ __typename: "Tenant", ...tenantOf(allowed(context, "tenant.read")) }),
    employees: (_parent, args, context) => {
      const session = allowed(context, "employee.read") as MockSession;
      const all = storeOf(session.tenantId).all("Employee");
      const scope = roleByName(session.role).permissions.find((entry) => entry.permission === "employee.read")?.scope;
      const search = typeof args.search === "string" ? args.search.trim().toLowerCase() : "";
      const visible = (scope === "OWN" ? [ownEmployee(session, all)].filter((e) => e !== undefined) : all)
        .filter((e) => !search || String(e.fullName).toLowerCase().includes(search) || String(e.position ?? "").toLowerCase().includes(search))
        .sort((a, b) => String(a.fullName).localeCompare(String(b.fullName)) || a.id.localeCompare(b.id));
      return connection("EmployeeConnection", visible, args);
    },
  },
  Mutation: {
    employeeSave: (_parent, args, context) => {
      const session = allowed(context, "employee.manage");
      const store = storeOf(session.tenantId);
      const input = args.input as { fullName: string; position?: string | null; hiredOn?: string | null; leftOn?: string | null };
      const id = args.id as string | null | undefined;
      const version = args.version as number | null | undefined;
      const fullName = input.fullName.trim();
      if (!fullName) return refused("employee", null, "VALIDATION", "required", "Enter the name.", ["input", "fullName"]);
      if (fullName.length > NAME_MAX) return refused("employee", null, "VALIDATION", "too_long", "The name is too long.", ["input", "fullName"]);
      if ((input.position ?? "").length > NAME_MAX) return refused("employee", null, "VALIDATION", "too_long", "The position is too long.", ["input", "position"]);

      const now = store.now();
      const fields = {
        fullName,
        ...("position" in input ? { position: input.position?.trim() || null } : {}),
        ...("hiredOn" in input ? { hiredOn: input.hiredOn ?? null } : {}),
        ...("leftOn" in input ? { leftOn: input.leftOn ?? null } : {}),
      };
      if (!id) {
        const created = store.put({
          __typename: "Employee",
          id: newId(),
          createdAt: now,
          updatedAt: now,
          version: 1,
          position: null,
          hiredOn: null,
          leftOn: null,
          membership: null,
          ...fields,
        });
        return { employee: created, errors: [] };
      }
      const current = store.get("Employee", id);
      if (!current) return refused("employee", null, "NOT_FOUND", null, "No employee has this id.", ["id"]);
      if (version != null && version !== current.version) return refused("employee", current, "CONFLICT", "version_old", "The employee was changed in the meantime.");
      Object.assign(current, fields, { updatedAt: now, version: Number(current.version) + 1 });
      return { employee: current, errors: [] };
    },
  },
};

const accountResolvers: Record<string, Record<string, Resolver>> = {
  Query: {
    account: (_parent, _args, context) => {
      const session = allowed(context, "self.read") as MockSession;
      return {
        ...MOCK_ACCOUNT,
        createdAt: MOCK_NOW,
        updatedAt: MOCK_NOW,
        version: 1,
        emailVerified: true,
        hasPassword: true,
        linkedProviders: [],
        sessions: [],
        memberships: TENANTS.map((tenant) => ({
          id: `${tenant.id}-membership`,
          tenantSlug: tenant.slug,
          tenantName: tenant.legalName,
          roleName: roleIn(tenant, session.role),
          status: "ACTIVE",
        })),
      };
    },
  },
};

const PAYLOAD_CODES = new Set([
  "APPROVAL_REQUIRED",
  "CONFLICT",
  "FORBIDDEN",
  "GUARD_FAILED",
  "INVALID_TRANSITION",
  "LIMIT_REACHED",
  "NOT_FOUND",
  "RATE_LIMITED",
  "READ_ONLY",
  "VALIDATION",
]);
const TOP_LEVEL_CODES = new Set<TopLevelCode>(["UNAUTHENTICATED", "NOT_FOUND", "FORBIDDEN", "VALIDATION", "RATE_LIMITED", "NOT_IMPLEMENTED", "INTERNAL"]);

/** Answers with the error that the header X-Mock-Error asks for, or runs the resolver. */
function honourMockError(resolve: Resolver, isMutation: boolean): Resolver {
  return (parent, args, context, info) => {
    const asked = context.request.headers.get(MOCK_ERROR_HEADER);
    if (!asked) return resolve(parent, args, context, info);
    const [code, reason = null] = asked.split("/");
    if (isMutation && PAYLOAD_CODES.has(code) && code !== "RATE_LIMITED") {
      return refused(null, null, code, reason, `Mock error ${asked}.`, code === "VALIDATION" ? ["input", "fullName"] : null);
    }
    if (TOP_LEVEL_CODES.has(code as TopLevelCode)) throw new AppError(code as TopLevelCode, `Mock error ${asked}.`);
    throw new AppError("VALIDATION", `${MOCK_ERROR_HEADER} names no known code: ${asked}.`);
  };
}

/** Reads a field of a record: links become the records they point to, and allowedEvents follows status and role. */
function fieldResolver(type: GraphQLObjectType, field: GraphQLField<unknown, unknown>): Resolver {
  return (parent, args, context) => {
    const record = parent as Record<string, unknown>;
    const store = context.session ? storeOf(context.session.tenantId) : null;
    if (field.name === "allowedEvents" && typeof record.__typename === "string" && typeof record.status === "string") {
      return allowedEvents(catalog, record as MockRecord, context.session);
    }
    const value = record[field.name];
    if (value === undefined && field.args.length === 0) return null;
    if (value === undefined && store) {
      // A field with arguments, such as a nested list, is computed when read: every record of its type.
      const named = getNamedType(field.type);
      const nodesField = isObjectType(named) ? named.getFields().nodes : undefined;
      const nodeType = nodesField ? getNamedType(nodesField.type) : null;
      if (nodeType && isNodeType(nodeType)) return connection(named.name, store.all(nodeType.name), args);
      if (isNodeType(named)) return store.all(named.name);
      return store.generator.value(field.type, field.name, type.name, 0, 1);
    }
    if (!store) return value;
    const resolved = store.deref(value);
    // A link to a record that does not exist, such as an invented id in an input, shows the first record of its type,
    // so a required field is never empty. The mock checks no references.
    if (resolved === null && isNonNullType(field.type)) {
      const named = getNamedType(field.type);
      if (isNodeType(named)) return store.all(named.name)[0] ?? null;
    }
    return resolved;
  };
}

/**
 * The schema with the mock resolvers. Root fields in REAL_OPERATIONS keep the real resolver.
 * `own` are the hand-written mocks; every other root field gets the generic one when `generic` is true, NOT_IMPLEMENTED otherwise.
 */
function mockSchema(schema: GraphQLSchema, own: Record<string, Record<string, Resolver>>, generic: boolean): GraphQLSchema {
  const resolvers: Record<string, Record<string, Resolver>> = {};
  const roots = new Set([schema.getQueryType(), schema.getMutationType(), schema.getSubscriptionType()].filter(Boolean));
  for (const type of [schema.getQueryType(), schema.getMutationType()]) {
    if (!type) continue;
    const isMutation = type === schema.getMutationType();
    resolvers[type.name] = Object.fromEntries(
      Object.values(type.getFields())
        .filter((field) => !REAL_OPERATIONS.includes(field.name))
        .map((field) => {
          const mock = own[type.name]?.[field.name] ?? (generic ? (isMutation ? genericMutation(field) : genericQuery(field)) : (notBuilt(field.name) as Resolver));
          return [field.name, honourMockError(mock, isMutation)];
        }),
    );
  }
  if (generic) {
    for (const type of Object.values(schema.getTypeMap())) {
      if (!isObjectType(type) || roots.has(type) || type.name.startsWith("__")) continue;
      resolvers[type.name] = Object.fromEntries(Object.values(type.getFields()).map((field) => [field.name, fieldResolver(type, field)]));
    }
  }
  return addResolversToSchema({ schema, resolvers, updateResolversInPlace: false });
}

export const mockStaffSchema = mockSchema(staffSchema, staffResolvers, true);
export const mockAccountSchema = mockSchema(accountSchema, accountResolvers, false);
