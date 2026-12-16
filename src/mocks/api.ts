import { addResolversToSchema } from "@graphql-tools/schema";
import { GraphQLObjectType, type GraphQLFieldResolver, type GraphQLSchema } from "graphql";
import type { RequestContext } from "@/platform/context";
import { AppError, type TopLevelCode } from "@/platform/errors";
import { accountSchema } from "@/platform/graphql/account/schema";
import type { GraphQLContext } from "@/platform/graphql/context";
import { notBuilt } from "@/platform/graphql/resolvers";
import { allowed } from "@/platform/graphql/session";
import { staffSchema } from "@/platform/graphql/staff/schema";
import { newId } from "@/platform/ids";
import { alphaEmployees, MOCK_ACCOUNT, MOCK_NOW, roleByName, TENANTS, type MockEmployee, type MockTenant } from "./fixtures";
import { ROLE_NAMES, type RoleName } from "./roles";

// The mock API of MVP-F1: the shell and the employees page work without a database and without sign-in.
// MVP-I1 extends it to every MVP operation. It has no business rules: it checks types, permissions and versions only.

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

// Changes stay in memory until a restart. Next loads route handlers and pages as separate copies of this module,
// so the records live on globalThis, where both copies find the same ones.
interface MockState {
  employees: Map<string, MockEmployee[]>;
  clock: number;
}

const holder = globalThis as typeof globalThis & { __prorabMock?: MockState };

function state(): MockState {
  holder.__prorabMock ??= { employees: new Map([[TENANTS[0].id, alphaEmployees()]]), clock: 0 };
  return holder.__prorabMock;
}

/** Brings back the example records. Tests call it between cases. */
export function resetMock(): void {
  holder.__prorabMock = undefined;
}

function tenantOf(context: RequestContext): MockTenant {
  return TENANTS.find((tenant) => tenant.id === context.tenantId)!;
}

/** The role of the person in a company: the chosen role in alpha, Owner in beta. */
function roleIn(tenant: MockTenant, role: RoleName): RoleName {
  return tenant.slug === "alpha" ? role : "Owner";
}

const memberIdOf = (tenant: MockTenant, role: RoleName) => `${tenant.id.slice(0, -4)}${(ROLE_NAMES.indexOf(role) + 1).toString().padStart(4, "f")}`;

/** The mock session of a company for a role, or null if the company is unknown. */
export function mockSession(slug: string, role: RoleName, requestId: string = newId()): (RequestContext & { role: RoleName }) | null {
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
  return { ...role, createdAt: MOCK_NOW, updatedAt: MOCK_NOW, version: 1, isSystem: true };
}

function employeeNode(employee: MockEmployee) {
  const { membership } = employee;
  return {
    ...employee,
    membership: membership && {
      id: `${employee.id}-m`,
      status: membership.status,
      name: employee.fullName,
      role: roleNode(membership.role),
    },
  };
}

function listOf(context: RequestContext): MockEmployee[] {
  const { employees } = state();
  const list = employees.get(context.tenantId) ?? [];
  employees.set(context.tenantId, list);
  return list;
}

/** The employee of the signed-in member, for the scope OWN. */
function ownEmployee(context: RequestContext & { role?: RoleName }, list: MockEmployee[]) {
  return list.find((employee) => employee.membership?.status === "ACTIVE" && employee.membership.role === context.role);
}

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

const NAME_MAX = 200;

const staffResolvers: Record<string, Record<string, Resolver>> = {
  Query: {
    me: (_parent, _args, context) => {
      const session = allowed(context, "self.read") as RequestContext & { role: RoleName };
      const tenant = tenantOf(session);
      return {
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
    tenant: (_parent, _args, context) => tenantOf(allowed(context, "tenant.read")),
    employees: (_parent, args, context) => {
      const session = allowed(context, "employee.read") as RequestContext & { role: RoleName };
      const all = listOf(session);
      const scope = roleByName(session.role).permissions.find((entry) => entry.permission === "employee.read")?.scope;
      const search = typeof args.search === "string" ? args.search.trim().toLowerCase() : "";
      const visible = (scope === "OWN" ? [ownEmployee(session, all)].filter((e) => e !== undefined) : all)
        .filter((e) => !search || e.fullName.toLowerCase().includes(search) || (e.position ?? "").toLowerCase().includes(search))
        .sort((a, b) => a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id));
      const first = Math.min(Math.max(Number(args.first ?? 50), 1), 100);
      const start = typeof args.after === "string" ? visible.findIndex((e) => e.id === args.after) + 1 : 0;
      const nodes = visible.slice(start, start + first);
      return {
        nodes: nodes.map(employeeNode),
        pageInfo: { hasNextPage: start + first < visible.length, endCursor: nodes.at(-1)?.id ?? null },
        totalCount: visible.length,
      };
    },
  },
  Mutation: {
    employeeSave: (_parent, args, context) => {
      const session = allowed(context, "employee.manage");
      const list = listOf(session);
      const input = args.input as { fullName: string; position?: string | null; hiredOn?: string | null; leftOn?: string | null };
      const id = args.id as string | null | undefined;
      const version = args.version as number | null | undefined;
      const fullName = input.fullName.trim();
      if (!fullName) return refused("VALIDATION", "required", "Enter the name.", ["input", "fullName"]);
      if (fullName.length > NAME_MAX) return refused("VALIDATION", "too_long", "The name is too long.", ["input", "fullName"]);
      if ((input.position ?? "").length > NAME_MAX) return refused("VALIDATION", "too_long", "The position is too long.", ["input", "position"]);

      const now = new Date(Date.parse(MOCK_NOW) + ++state().clock * 1000).toISOString();
      const fields = {
        fullName,
        ...("position" in input ? { position: input.position?.trim() || null } : {}),
        ...("hiredOn" in input ? { hiredOn: input.hiredOn ?? null } : {}),
        ...("leftOn" in input ? { leftOn: input.leftOn ?? null } : {}),
      };
      if (!id) {
        const created: MockEmployee = {
          id: newId(),
          createdAt: now,
          updatedAt: now,
          version: 1,
          position: null,
          hiredOn: null,
          leftOn: null,
          membership: null,
          ...fields,
        };
        list.push(created);
        return { employee: employeeNode(created), errors: [] };
      }
      const current = list.find((employee) => employee.id === id);
      if (!current) return refused("NOT_FOUND", null, "No employee has this id.", ["id"]);
      if (version != null && version !== current.version) {
        return { employee: employeeNode(current), errors: [userError("CONFLICT", "version_old", "The employee was changed in the meantime.", null)] };
      }
      Object.assign(current, fields, { updatedAt: now, version: current.version + 1 });
      return { employee: employeeNode(current), errors: [] };
    },
  },
};

const accountResolvers: Record<string, Record<string, Resolver>> = {
  Query: {
    account: (_parent, _args, context) => {
      const session = allowed(context, "self.read") as RequestContext & { role: RoleName };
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

function userError(code: string, reason: string | null, message: string, field: string[] | null) {
  return { code, reason, message, field, details: null };
}

function refused(code: string, reason: string | null, message: string, field: string[] | null) {
  return { errors: [userError(code, reason, message, field)] };
}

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
      return refused(code, reason, `Mock error ${asked}.`, code === "VALIDATION" ? ["input", "fullName"] : null);
    }
    if (TOP_LEVEL_CODES.has(code as TopLevelCode)) throw new AppError(code as TopLevelCode, `Mock error ${asked}.`);
    throw new AppError("VALIDATION", `${MOCK_ERROR_HEADER} names no known code: ${asked}.`);
  };
}

/** The schema with the mock resolvers. Operations without one answer NOT_IMPLEMENTED. */
function mockSchema(schema: GraphQLSchema, mocks: Record<string, Record<string, Resolver>>): GraphQLSchema {
  const resolvers: Record<string, Record<string, Resolver>> = {};
  for (const type of [schema.getQueryType(), schema.getMutationType()]) {
    if (!(type instanceof GraphQLObjectType)) continue;
    const isMutation = type === schema.getMutationType();
    resolvers[type.name] = Object.fromEntries(
      Object.keys(type.getFields()).map((field) => [
        field,
        honourMockError(mocks[type.name]?.[field] ?? (notBuilt(field) as Resolver), isMutation),
      ]),
    );
  }
  return addResolversToSchema({ schema, resolvers, updateResolversInPlace: false });
}

export const mockStaffSchema = mockSchema(staffSchema, staffResolvers);
export const mockAccountSchema = mockSchema(accountSchema, accountResolvers);
