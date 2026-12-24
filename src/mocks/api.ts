import { addResolversToSchema } from "@graphql-tools/schema";
import { cookieValue } from "@/platform/auth/request";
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
import {
  changeEmail,
  changePassword,
  createWorkspace,
  endOtherSessions,
  endSession,
  authState,
  mockTenants,
  resetMockAuth,
  MOCK_SESSION_COOKIE,
  saveName,
  sessionById,
  slugFree,
  type MockLogin,
  type WorkspaceInput,
} from "./auth";
import { dateInZone } from "@/platform/time/zones";
import { FRESH_RECORDS, type FreshKind } from "./fresh";
import { addTourRecords, tourRecordIds } from "./demo-tour";
import { alphaEmployees, alphaLocations, alphaServices, alphaTaxRates, DEMO_LOGINS, MOCK_ACCOUNT, MOCK_NOW, newCompanyRecords, roleByName, TENANTS, type MockEmployee, type MockTenant } from "./fixtures";
import { isNodeType } from "./generate";
import { fileResolvers } from "./files";
import { importResolvers } from "./imports";
import { INVOICE_MONEY_FIELDS, invoiceMoney, invoiceResolvers, pilotInvoiceEvents, settleCustomers } from "./invoices";
import { brandingResolvers } from "./branding";
import { portalResolvers } from "./portal";
import { portalSchema } from "@/platform/graphql/portal/schema";
import { demoKnowledgeRecords, knowledgeRecords, knowledgeResolvers } from "./knowledge";
import { aiRecords, aiResolvers } from "./ai";
import { REAL_OPERATIONS } from "./real-operations";
import { ROLE_NAMES, type RoleName } from "./roles";
import { closeStartList, markSetupDone, setupResolvers } from "./setup";
import { alphaOrders, orderResolvers } from "./orders";
import { customerResolvers } from "./customers";
import { addMockConversation, CONVERSATION_TOPIC, conversationEvents, conversationRecords, demoConversationRecords, conversationResolvers, type MockConversationKind } from "./conversations";
import { leadRecords, leadResolvers, linkWonOrder } from "./leads";
import { notificationRecords, notificationResolvers, notificationSubscription } from "./notifications";
import { announce, live as mockLive, liveResolvers } from "./live";
import { alphaTimeOff, scheduleResolvers } from "./schedule";
import { alphaShifts, shiftResolvers } from "./shifts";
import { alphaSkills, skillResolvers } from "./skills";
import { dashboardResolvers } from "./dashboard";
import { searchResolvers } from "./search";
import { membersOf, teamResolvers, type TeamDeps } from "./team";
import { quoteRecords, quoteResolvers } from "./quotes";
import { demoTaskRecords, taskRecords, taskResolvers } from "./tasks";
import { serviceAreaRecords, serviceAreaResolvers } from "./service-areas";
import { allowedEvents, applyInput, Catalog, directivesOf, payloadRecord, Store, transitionTo, type MockRecord } from "./store";
import { slugOfAddress } from "@/platform/company-address";

// The mock API of MVP-I1: every operation of the staff schema answers without a database, from example records of
// the company alpha. It has no business rules: it checks types, permissions, versions and the MVP transitions only.
// See docs/milestones/mvp/integration.md#mvp-i1-one-contract.

export { MOCK_SESSION_COOKIE };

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
  /** The store of each company, with the day in its zone on which its examples were made. */
  stores: Map<string, { store: Store; day: string }>;
}

const holder = globalThis as typeof globalThis & { __prorabMock?: MockState };

/**
 * The records of a company: alpha and the demo company have examples of every type, beta starts empty. The examples are made relative to
 * today in the zone of the company, such as the visits of today on My visits. After midnight there they are made again,
 * so a server that runs past midnight, as one in CI may, still shows today's examples.
 */
export function storeOf(tenantId: string): Store {
  holder.__prorabMock ??= { stores: new Map() };
  const { stores } = holder.__prorabMock;
  const tenant = mockTenants().find((candidate) => candidate.id === tenantId);
  const today = dateInZone(new Date(), tenant?.timeZone ?? "UTC");
  const kept = stores.get(tenantId);
  if (kept && kept.day === today) return kept.store;
  // Alpha and the demo company have done the setup; every other company starts as a new one, as after sign-up.
  const examples = tenantId === TENANTS[0].id || isDemoTenant(tenant);
  const fixed = examples ? alphaRecords(isDemoTenant(tenant)) : { Employee: [], CatalogItem: [], ...(tenant ? newCompanyRecords(tenant, today) : {}), ...leadRecords(false) };
  const store = new Store(catalog, examples, fixed as Record<string, MockRecord[]>);
  if (examples) {
    markSetupDone(store);
    linkWonOrder(store);
    settleCustomers(store);
    if (isDemoTenant(tenant)) {
      closeStartList(store);
      addTourRecords(store);
    }
  }
  stores.set(tenantId, { store, day: today });
  return store;
}

/** The first request without a visit: the order of the accepted example quote, which waits for "Plan visit" (PILOT-F4). */
const firstRequest = (orders: MockRecord[]) => orders.find((order) => order.status === "REQUESTED" && (order.appointments as unknown[]).length === 0) ?? null;

/**
 * The records of alpha: the setup, leads and customers, and orders with visits today and tomorrow. The demo company
 * gets the same records with its own logins: Anna Lopez in place of the owner of alpha, and the emails of the members
 * at demo.example, so the demo logins of PILOT-F10 are those members. Dina Roy, the specialist, has visits today.
 */
function alphaRecords(demo = false): Record<string, unknown[]> {
  const leads = leadRecords(true);
  const [location, south] = alphaLocations();
  const employees = demo ? alphaEmployees().map((employee) => (employee.fullName === MOCK_ACCOUNT.fullName ? { ...employee, fullName: DEMO_LOGINS.owner.fullName } : employee)) : alphaEmployees();
  const domain = demo ? DEMO_EMAIL_DOMAIN : ALPHA_EMAIL_DOMAIN;
  const owner = demo ? demoOwner(employees) : alphaOwner();
  const services = alphaServices() as unknown as Parameters<typeof alphaOrders>[0]["services"];
  const orders = alphaOrders({ customers: leads.Customer, services, employees, location: { id: location.id, timeZone: String(location.timeZone) }, south });
  const timeOff = alphaTimeOff({ employees, zone: String(location.timeZone) });
  const shifts = alphaShifts({ employees, location: { id: location.id, timeZone: String(location.timeZone) } });
  const employeeRecords = employees.map((employee) => employeeRecord(employee, domain));
  const serviceRecords = alphaServices() as unknown as MockRecord[];
  const skillRecords = alphaSkills({ employees: employeeRecords, services: serviceRecords });
  const records: Record<string, unknown[]> = { Employee: employeeRecords, Location: alphaLocations(), CatalogItem: serviceRecords, Skill: skillRecords, TaxRate: alphaTaxRates(), TimeOff: timeOff, Shift: shifts, ...leads, ...orders, ...conversationRecords(leads.Customer), ...notificationRecords({ ...leads, ...orders }), ...taskRecords({ ...leads, ...orders }, owner, alphaColleague(employees)), ...knowledgeRecords(), ...aiRecords("USD"), ...quoteRecords(leads.Customer, { id: location.id, timeZone: String(location.timeZone) }, owner, alphaServices(), Date.now(), firstRequest(orders.SalesOrder)), ...serviceAreaRecords(location, "USD") };
  if (!demo) return records;
  // The demo company has more of the pages that a visitor opens first: the inbox, the tasks and the knowledge (PILOT-B11).
  const specialist = employees.find((entry) => entry.fullName === DEMO_LOGINS.specialist.fullName);
  const more = [demoConversationRecords(leads.Customer), demoTaskRecords({ ...leads, ...orders }, owner, specialist ? { id: `${specialist.id}-m`, name: specialist.fullName } : null), demoKnowledgeRecords()];
  for (const extra of more) for (const [type, rows] of Object.entries(extra)) records[type] = [...(records[type] ?? []), ...rows];
  return records;
}

/** The owner of alpha as the example login signs in: the member of the session, for the example tasks. */
const alphaOwner = () => ({ id: memberIdOf(TENANTS[0], "Owner"), name: MOCK_ACCOUNT.fullName });

/** The emails of the members of alpha and of the demo company: the first name at this domain. */
const ALPHA_EMAIL_DOMAIN = "alpha.example";
const DEMO_EMAIL_DOMAIN = "demo.example";

/** The owner of the demo company: the member whose email is that of the demo login of the owner. */
function demoOwner(employees: MockEmployee[]) {
  const employee = employees.find((entry) => entry.fullName === DEMO_LOGINS.owner.fullName)!;
  return { id: `${employee.id}-m`, name: employee.fullName };
}

/** Another active member of alpha, for an example task of someone else. */
function alphaColleague(employees: MockEmployee[]) {
  const employee = employees.find((entry) => entry.membership?.status === "ACTIVE" && entry.membership.role !== "Owner");
  return employee ? { id: `${employee.id}-m`, name: employee.fullName } : null;
}

/** Brings back the example records. Tests call it between cases. */
export function resetMock(): void {
  holder.__prorabMock = undefined;
  resetMockAuth();
}

/** A signed-in person in the mock: in a company (tenantId set) or on the account pages (tenantId empty). */
/** `locationIds`: the locations the member is limited to, as `StaffAccess.locationIds` on the server; null for all. */
export type MockSession = RequestContext & { role: RoleName; loginId: string; sessionId: string | null; locationIds: readonly string[] | null };

function tenantOf(context: RequestContext): MockTenant {
  return mockTenants().find((tenant) => tenant.id === context.tenantId)!;
}

const memberIdOf = (tenant: MockTenant, role: RoleName) => `${tenant.id.slice(0, -4)}${(ROLE_NAMES.indexOf(role) + 1).toString().padStart(4, "f")}`;

/**
 * The member id of a session: the example login has one per role, so each role of /mock/sign-in is its own person; any
 * other login, such as one that joined in a test, is its own membership, so leads and visits tie to it (#159).
 */
function actorIdOf(tenant: MockTenant, role: RoleName, loginId: string): string {
  if (loginId === MOCK_ACCOUNT.id) return memberIdOf(tenant, role);
  const email = authState().logins.get(loginId)?.email;
  const member = membersOf(teamDeps, tenant.id).find((candidate) => candidate.email === email);
  return member ? String(member.id) : memberIdOf(tenant, role);
}

function companySession(tenant: MockTenant, role: RoleName, loginId: string, sessionId: string | null, requestId: string, locationIds: readonly string[] | null = null): MockSession {
  const permissions = new Set(roleByName(role).permissions.map((entry) => entry.permission));
  return {
    tenantId: tenant.id,
    actor: { type: "member", id: actorIdOf(tenant, role, loginId) },
    requestId,
    now: new Date(),
    can: (permission) => permissions.has(permission),
    role,
    loginId,
    sessionId,
    locationIds,
  };
}

/**
 * The ids of alpha's locations with these names, ignoring case, for a session limited to them. Null if a name is
 * unknown.
 */
export function alphaLocationIdsOf(names: readonly string[]): string[] | null {
  const locations = storeOf(TENANTS[0].id).all("Location");
  const ids = names.map((name) => locations.find((location) => String(location.name).toLowerCase() === name.trim().toLowerCase())?.id);
  return ids.every((id) => id !== undefined) ? [...new Set(ids as string[])] : null;
}

/**
 * The employees a member limited to locations sees, as `employeesInRange` on the server: those without a login, those
 * whose member works at every location, and those limited to one of these locations.
 */
function employeeAt(locationIds: readonly string[] | null, employee: MockRecord): boolean {
  if (locationIds === null) return true;
  const membership = employee.membership as { locations?: { id: string }[] } | null;
  const own = membership?.locations ?? [];
  return !membership || own.length === 0 || own.some((location) => locationIds.includes(location.id));
}

/**
 * The session of the example login in a company with a role: the role in alpha, Owner in beta. Null if the company is unknown.
 * Tests use it; the pages find the session of the cookie with mockSessionOf.
 */
export function mockSession(slug: string, role: RoleName, requestId: string = newId()): MockSession | null {
  const tenant = TENANTS.find((candidate) => candidate.slug === slug);
  if (!tenant) return null;
  return companySession(tenant, tenant.slug === "alpha" ? role : "Owner", MOCK_ACCOUNT.id, null, requestId);
}

/** The role of a login in a company: the role chosen on /mock/sign-in for alpha, else that of its membership. */
function roleOfLogin(login: MockLogin, tenant: MockTenant, alphaRole: RoleName | null): RoleName | null {
  const membership = login.memberships.find((entry) => entry.tenantId === tenant.id);
  if (!membership) return null;
  return tenant.slug === "alpha" && alphaRole ? alphaRole : membership.role;
}

/**
 * The person of a mock session: in the company `slug`, or on the account pages when `slug` is null.
 * Null without a session, and for a company the login is not a member of.
 */
export function mockSessionOf(sessionId: string | null | undefined, slug: string | null, requestId: string = newId()): MockSession | null {
  const session = sessionById(sessionId);
  const login = session && authState().logins.get(session.loginId);
  if (!session || !login) return null;
  session.lastSeenAt = new Date().toISOString();
  if (slug === null) {
    return { tenantId: "", actor: { type: "member", id: login.id }, requestId, now: new Date(), can: () => false, role: "Owner", loginId: login.id, sessionId: session.id, locationIds: null };
  }
  const tenant = mockTenants().find((candidate) => candidate.slug === slug);
  const role = tenant ? roleOfLogin(login, tenant, session.alphaRole) : null;
  const locationIds = tenant?.slug === "alpha" ? (session.alphaLocationIds ?? null) : null;
  return tenant && role ? companySession(tenant, role, login.id, session.id, requestId, locationIds) : null;
}

/** Finds the mock session of a request to /t/{slug}/graphql or /account/graphql. Without the cookie nobody is signed in. */
export async function mockAuthenticate(request: Request): Promise<RequestContext | null> {
  const parts = new URL(request.url).pathname.split("/");
  return mockSessionOf(cookieValue(request, MOCK_SESSION_COOKIE), parts[1] === "t" ? decodeURIComponent(parts[2]) : null);
}

/** Finds the company of /t/{slug}/graphql among the mock companies. */
export async function mockCompanyOf(request: Request): Promise<string | null> {
  const slug = slugOfAddress(request.url);
  return mockTenants().find((tenant) => tenant.slug === slug)?.id ?? null;
}

/** The login of a session, or the example login for sessions that tests make without one. */
function loginOf(session: MockSession): MockLogin {
  return authState().logins.get(session.loginId) ?? authState().logins.get(MOCK_ACCOUNT.id)!;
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
function employeeRecord(employee: MockEmployee, domain = ALPHA_EMAIL_DOMAIN): MockRecord {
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
      email: `${employee.fullName.split(" ")[0].toLowerCase()}@${domain}`,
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

const teamDeps: TeamDeps = {
  storeOf,
  tenantOf: (tenantId) => mockTenants().find((tenant) => tenant.id === tenantId)!,
  connection,
  roleNode,
  roleOf: (context) => (context.session as MockSession).role,
  loginOf: (context) => loginOf(sessionOf(context, "account")),
  filterOf: (context, permission) => {
    const session = context.session as MockSession;
    const employee = ownEmployee(session, storeOf(session.tenantId).all("Employee"));
    const self = (employee?.membership as MockRecord | null)?.id ?? membersOf(teamDeps, session.tenantId).find((member) => member.email === loginOf(session).email)?.id;
    return {
      scope: roleByName(session.role).permissions.find((entry) => entry.permission === permission)?.scope ?? "ALL",
      membershipId: self === undefined ? null : String(self),
      employeeId: employee ? String(employee.id) : null,
      locationIds: session.locationIds,
    };
  },
};
const team = teamResolvers(teamDeps);
const setup = setupResolvers({ storeOf, tenantOf: teamDeps.tenantOf, connection, membersOf: (tenantId) => membersOf(teamDeps, tenantId) });

const leads = leadResolvers({
  storeOf,
  connection,
  actorOf: (context) => {
    const session = context.session as MockSession;
    return { type: "MEMBER", id: session.actor.id ?? "", name: loginOf(session).fullName };
  },
  ownOnly: (context, permission) => roleByName((context.session as MockSession).role).permissions.find((entry) => entry.permission === permission)?.scope === "OWN",
});

const orders = orderResolvers({
  storeOf,
  connection,
  actorOf: (context) => {
    const session = context.session as MockSession;
    return { type: "MEMBER", id: session.actor.id ?? "", name: loginOf(session).fullName };
  },
  ownOnly: (context, permission) => roleByName((context.session as MockSession).role).permissions.find((entry) => entry.permission === permission)?.scope === "OWN",
  locationIdsOf: (context) => (context.session as MockSession).locationIds ?? null,
  employeeInRange: (context, employee, locationId) => {
    const session = context.session as MockSession;
    if (roleByName(session.role).permissions.find((entry) => entry.permission === "schedule.read")?.scope === "OWN") {
      if (ownEmployee(session, storeOf(session.tenantId).all("Employee"))?.id !== employee.id) return false;
    }
    return employeeAt(session.locationIds, employee) && employeeAt([locationId], employee);
  },
});

const customers = customerResolvers({
  storeOf,
  connection,
  actorOf: (context) => {
    const session = context.session as MockSession;
    return { type: "MEMBER", id: session.actor.id ?? "", name: loginOf(session).fullName };
  },
  ownOnly: (context, permission) => roleByName((context.session as MockSession).role).permissions.find((entry) => entry.permission === permission)?.scope === "OWN",
  countryOf: (tenantId) => mockTenants().find((tenant) => tenant.id === tenantId)?.country ?? "US",
});

/** The employee of a person whose range of the permission is "own", or undefined for every employee. */
function ownEmployeeIdOf(context: GraphQLContext, permission: string): string | null | undefined {
  const session = context.session as MockSession;
  if (roleByName(session.role).permissions.find((entry) => entry.permission === permission)?.scope !== "OWN") return undefined;
  return ownEmployee(session, storeOf(session.tenantId).all("Employee"))?.id ?? null;
}

const schedule = scheduleResolvers({
  storeOf,
  connection,
  actorOf: (context) => {
    const session = context.session as MockSession;
    return { type: "MEMBER", id: session.actor.id ?? "", name: loginOf(session).fullName };
  },
  transitionTo: (record, event) => transitionTo(catalog, record, event),
  ownEmployeeId: ownEmployeeIdOf,
  locationIdsOf: (context) => (context.session as MockSession).locationIds ?? null,
});

const shifts = shiftResolvers({ storeOf, ownEmployeeId: ownEmployeeIdOf });
const skills = skillResolvers({ storeOf });

const conversations = conversationResolvers({
  storeOf,
  connection,
  actorOf: (context) => {
    const session = context.session as MockSession;
    return { type: "MEMBER", id: session.actor.id ?? "", name: loginOf(session).fullName };
  },
  live: mockLive,
});

const knowledge = knowledgeResolvers({ storeOf, connection });
const ai = aiResolvers({ storeOf, currencyOf: (tenantId) => mockTenants().find((tenant) => tenant.id === tenantId)!.currency });

const branding = brandingResolvers({ storeOf, legalNameOf: (tenantId) => teamDeps.tenantOf(tenantId).legalName });

const invoices = invoiceResolvers({ storeOf, connection, actorName: (context) => loginOf(context.session as MockSession).fullName });

/** Who approves a quote in the mock: owners and admins, as their limits have no end (PILOT-B4). */
const APPROVER_ROLES = ["Owner", "Admin"];

const quotes = quoteResolvers({ storeOf, priceLines: orders.priceLines, actorOf: (context) => {
  const session = context.session as MockSession;
  return { type: "MEMBER", id: session.actor.id ?? "", name: loginOf(session).fullName };
}, roleOf: (context) => (context.session as MockSession).role,
// Every role of the example login has its name, so the author is left out by id and by name.
approversOf: (tenantId, author) =>
  membersOf(teamDeps, tenantId)
    .filter((member) => member.status === "ACTIVE" && APPROVER_ROLES.includes(String((member.role as { name: string }).name)) && member.id !== author.id && member.name !== author.name)
    .map((member) => ({ id: String(member.id), name: String(member.name) })) });

const tasks = taskResolvers({
  storeOf,
  connection,
  ownOnly: (context, permission) => roleByName((context.session as MockSession).role).permissions.find((entry) => entry.permission === permission)?.scope === "OWN",
  memberOf: (context, id) => {
    const session = context.session as MockSession;
    if (id === session.actor.id) return { __typename: "Membership", id, name: loginOf(session).fullName };
    return membersOf(teamDeps, session.tenantId).find((member) => member.id === id && member.status === "ACTIVE") ?? null;
  },
  actorOf: (context) => {
    const session = context.session as MockSession;
    return { type: "MEMBER", id: session.actor.id ?? "", name: loginOf(session).fullName };
  },
});

const serviceAreas = serviceAreaResolvers({
  storeOf,
  locationIdsOf: (context) => (context.session as MockSession).locationIds ?? null,
  currencyOf: (tenantId) => mockTenants().find((tenant) => tenant.id === tenantId)?.currency ?? "USD",
});

const notifications = notificationResolvers({ storeOf, connection, isOwner: (context) => (context.session as MockSession).role === "Owner" });
const search = searchResolvers({ storeOf, lists: { customers: customers.Query.customers, leads: leads.Query.leads, orders: orders.Query.orders, invoices: invoices.Query.invoices } });

const dashboard = dashboardResolvers({
  lists: { orders: orders.Query.orders, invoices: invoices.Query.invoices, payments: invoices.Query.payments, leads: leads.Query.leads, conversations: conversations.Query.conversations, pipelines: leads.Query.pipelines,
    // Read when asked: the employees list is a resolver of staffResolvers below.
    employees: (...call) => staffResolvers.Query.employees(...call),
    appointments: schedule.Query.appointments,
    timeOff: schedule.Query.timeOff,
    customers: customers.Query.customers,
  },
  zoneOf: (context) => tenantOf(context.session as MockSession).timeZone,
  locationIdsOf: (context) => (context.session as MockSession).locationIds,
  locationOf: (context, locationId) => {
    const session = context.session as MockSession;
    const all = storeOf(session.tenantId).all("Location").filter((location) => !location.archivedAt && (session.locationIds == null || session.locationIds.includes(location.id)));
    return locationId ? all.find((location) => location.id === locationId) : all.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0];
  },
});

const imports = importResolvers({
  storeOf,
  actorOf: (context) => {
    const session = context.session as MockSession;
    return { type: "MEMBER", id: session.actor.id ?? "", name: loginOf(session).fullName };
  },
  ownOnly: (context, permission) => roleByName((context.session as MockSession).role).permissions.find((entry) => entry.permission === permission)?.scope === "OWN",
  countryOf: (tenantId) => mockTenants().find((tenant) => tenant.id === tenantId)?.country ?? "US",
});

const files = fileResolvers({
  storeOf,
  actorOf: (context) => {
    const session = context.session as MockSession;
    return { type: "MEMBER", id: session.actor.id ?? "", name: loginOf(session).fullName };
  },
});

const staffResolvers: Record<string, Record<string, Resolver>> = {
  Query: {
    ...setup.Query,
    ...team.Query,
    ...leads.Query,
    ...customers.Query,
    ...orders.Query,
    ...schedule.Query,
    ...shifts.Query,
    ...skills.Query,
    ...invoices.Query,
    ...conversations.Query,
    ...notifications.Query,
    ...search.Query,
    ...dashboard.Query,
    ...tasks.Query,
    ...serviceAreas.Query,
    ...knowledge.Query,
    ...ai.Query,
    ...branding.Query,
    ...imports.Query,
    me: (_parent, _args, context) => {
      const session = allowed(context, "self.read") as MockSession;
      const login = loginOf(session);
      return {
        __typename: "Membership",
        id: session.actor.id,
        createdAt: MOCK_NOW,
        updatedAt: MOCK_NOW,
        version: 1,
        name: login.fullName,
        email: login.email,
        status: "ACTIVE",
        role: roleNode(session.role),
        locations: (session.locationIds ?? []).map((id) => storeOf(session.tenantId).get("Location", id)).filter((location) => location != null),
        allowedEvents: [],
        // The employee of the example login is the active one with the same role, as for employees of "own" range.
        employee: ownEmployee(session, storeOf(session.tenantId).all("Employee")) ?? null,
        lastSeenAt: MOCK_NOW,
      };
    },
    tenant: (_parent, _args, context) => {
      const tenant = tenantOf(allowed(context, "tenant.read"));
      // The mocks have no AI that answers, so Return to AI stays off with its reason, as before PILOT-B3.
      return { __typename: "Tenant", ...tenant, isDemo: isDemoTenant(tenant), aiAnswersNow: false };
    },
    // PILOT-F11: the ids of the records of the tour, only in the demo company, as the server's demoRecords.
    demoRecords: (_parent, _args, context) => {
      const session = allowed(context, "self.read");
      return isDemoTenant(tenantOf(session)) ? tourRecordIds(storeOf(session.tenantId)) : null;
    },
    employees: (_parent, args, context) => {
      const session = allowed(context, "employee.read") as MockSession;
      const all = storeOf(session.tenantId).all("Employee");
      const scope = roleByName(session.role).permissions.find((entry) => entry.permission === "employee.read")?.scope;
      const search = typeof args.search === "string" ? args.search.trim().toLowerCase() : "";
      const visible = (scope === "OWN" ? [ownEmployee(session, all)].filter((e) => e !== undefined) : all)
        .filter((e) => employeeAt(session.locationIds, e))
        .filter((e) => !search || String(e.fullName).toLowerCase().includes(search) || String(e.position ?? "").toLowerCase().includes(search))
        .sort((a, b) => String(a.fullName).localeCompare(String(b.fullName)) || a.id.localeCompare(b.id));
      return connection("EmployeeConnection", visible, args);
    },
  },
  Mutation: {
    ...setup.Mutation,
    ...team.Mutation,
    ...leads.Mutation,
    ...customers.Mutation,
    ...orders.Mutation,
    ...schedule.Mutation,
    ...shifts.Mutation,
    ...skills.Mutation,
    ...files.Mutation,
    ...invoices.Mutation,
    ...conversations.Mutation,
    ...notifications.Mutation,
    ...tasks.Mutation,
    ...serviceAreas.Mutation,
    ...knowledge.Mutation,
    ...quotes.Mutation,
    ...ai.Mutation,
    ...branding.Mutation,
    ...imports.Mutation,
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
          skills: [],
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

function accountNode(login: MockLogin, current: MockSession) {
  const sessions = [...authState().sessions.values()]
    .filter((session) => session.loginId === login.id)
    .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt))
    .map((session) => ({ id: session.id, device: session.device, lastSeenAt: session.lastSeenAt, current: session.id === current.sessionId }));
  const memberships = login.memberships.flatMap((membership) => {
    const tenant = mockTenants().find((candidate) => candidate.id === membership.tenantId);
    if (!tenant) return [];
    // A session that tests make has no stored session; its role in alpha is that of the session itself.
    const alphaRole = authState().sessions.get(current.sessionId ?? "")?.alphaRole ?? (current.tenantId === TENANTS[0].id ? current.role : null);
    return [{ id: `${tenant.id}-membership`, tenantSlug: tenant.slug, tenantName: tenant.legalName, roleName: roleOfLogin(login, tenant, alphaRole), status: tenant.status === "READ_ONLY" ? "SUSPENDED" : "ACTIVE" }];
  });
  return {
    id: login.id,
    email: login.email,
    fullName: login.fullName,
    createdAt: login.createdAt,
    updatedAt: login.updatedAt,
    version: login.version,
    emailVerified: login.verified,
    hasPassword: true,
    linkedProviders: [],
    sessions,
    memberships,
    mfaEnabled: false,
    mfaRequired: false,
    factors: [],
    recoveryCodesLeft: 0,
    termsDue: [],
  };
}

/** The signed-in login of an account operation. */
function accountOf(context: GraphQLContext): { login: MockLogin; session: MockSession } {
  const session = sessionOf(context, "account");
  return { login: loginOf(session), session };
}

/** The payload of an account change: the account, or the errors. */
function accountPayload(context: GraphQLContext, change: (login: MockLogin, session: MockSession) => { errors: unknown[] }) {
  const { login, session } = accountOf(context);
  const { errors } = change(login, session);
  return { account: errors.length > 0 ? null : accountNode(login, session), errors: errors.map((error) => ({ ...(error as object), details: null })) };
}

const accountResolvers: Record<string, Record<string, Resolver>> = {
  Query: {
    account: (_parent, _args, context) => {
      const { login, session } = accountOf(context);
      return accountNode(login, session);
    },
    ...team.Account.Query,
    slugAvailable: (_parent, args, context) => {
      sessionOf(context, "account");
      return slugFree(String(args.slug));
    },
  },
  Mutation: {
    ...team.Account.Mutation,
    accountSave: (_parent, args, context) => accountPayload(context, (login) => saveName(login, String(args.fullName))),
    passwordChange: (_parent, args, context) =>
      accountPayload(context, (login, session) => changePassword(login, session.sessionId ?? "", (args.current as string | null) ?? null, String(args.new))),
    emailChange: (_parent, args, context) => accountPayload(context, (login) => changeEmail(login, String(args.newEmail), (args.current as string | null) ?? null)),
    sessionEnd: (_parent, args, context) => accountPayload(context, (login) => endSession(login, String(args.id))),
    sessionsEndOthers: (_parent, _args, context) => accountPayload(context, (login, session) => endOtherSessions(login, session.sessionId ?? "")),
    workspaceCreate: (_parent, args, context) => {
      const { login } = accountOf(context);
      const { tenant, errors } = createWorkspace(login, args.input as WorkspaceInput);
      return {
        workspace: tenant && { slug: tenant.slug, name: tenant.legalName, url: new URL(`/t/${tenant.slug}`, context.request.url).href },
        errors: errors.map((error) => ({ ...error, details: null })),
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

/** True for the company of the public demo (PILOT-F10). */
function isDemoTenant(tenant: MockTenant | undefined): boolean {
  return tenant?.isDemo === true;
}

/** The message of the refusal of a change in the demo, as the server gives it (PILOT-B11). */
const DEMO_REFUSAL = "Changes are switched off in the demo.";

/** Refuses every change in the demo company with READ_ONLY and the reason `demo`, as the server does (PILOT-B11). */
function refusedInDemo(resolve: Resolver): Resolver {
  return (parent, args, context, info) => {
    const tenantId = context.session?.tenantId;
    const tenant = tenantId ? mockTenants().find((candidate) => candidate.id === tenantId) : undefined;
    if (isDemoTenant(tenant)) return refused(null, null, "READ_ONLY", "demo", DEMO_REFUSAL);
    return resolve(parent, args, context, info);
  };
}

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
    // The team mock gives the events of a membership itself, as MVP-B4 lists them.
    if (field.name === "allowedEvents" && record.__typename === "Membership" && typeof record.status === "string" && context.session) {
      return team.eventsOf(record as MockRecord, context);
    }
    if (field.name === "allowedEvents" && record.__typename === "Conversation" && typeof record.status === "string") return conversationEvents(record.status, context.session);
    if (field.name === "allowedEvents" && record.__typename === "Invoice" && typeof record.status === "string") {
      return [...allowedEvents(catalog, record as MockRecord, context.session), ...pilotInvoiceEvents(record.status, context.session)];
    }
    if (field.name === "allowedEvents" && typeof record.__typename === "string" && typeof record.status === "string") {
      return allowedEvents(catalog, record as MockRecord, context.session);
    }
    // The money of an invoice follows its lines, total and balance, which change with each payment (#357).
    if (record.__typename === "Invoice" && INVOICE_MONEY_FIELDS.includes(field.name)) return invoiceMoney(record as MockRecord)[field.name];
    const value = record[field.name];
    // A field with arguments that a mock gives as a function of them, such as recentActivity(first) of the dashboard.
    if (typeof value === "function") return (value as (args: Record<string, unknown>) => unknown)(args as Record<string, unknown>);
    // A field that the stored record lacks, such as one a later phase adds to a type, gets a generated value if it is
    // required, so the mock still answers every operation.
    if (value === undefined && field.args.length === 0) return store && isNonNullType(field.type) ? store.generator.value(field.type, field.name, type.name, 0, 1) : null;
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

/** Tells the open calendars about the visits that a change returns, once it is done. See src/mocks/live.ts. */
function announced(resolve: Resolver): Resolver {
  return (parent, args, context, info) => {
    const result = resolve(parent, args, context, info);
    const tenantId = context.session?.tenantId;
    if (tenantId) void Promise.resolve(result).then((payload) => announce(tenantId, payload));
    return result;
  };
}

/**
 * The schema with the mock resolvers. Root fields in REAL_OPERATIONS keep the real resolver.
 * `own` are the hand-written mocks; every other root field gets the generic one when `generic` is true, NOT_IMPLEMENTED otherwise.
 * `live` are the subscriptions; with them, every change tells their listeners about the visits it returns.
 */
function mockSchema(
  schema: GraphQLSchema,
  own: Record<string, Record<string, Resolver>>,
  generic: boolean,
  live?: Record<string, { subscribe: GraphQLFieldResolver<unknown, GraphQLContext, never>; resolve: (value: MockRecord) => unknown }>,
): GraphQLSchema {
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
          const answer = honourMockError(isMutation ? refusedInDemo(mock) : mock, isMutation);
          return [field.name, isMutation && live ? announced(answer) : answer];
        }),
    );
  }
  const subscription = schema.getSubscriptionType();
  if (subscription && live) resolvers[subscription.name] = live as unknown as Record<string, Resolver>;
  if (generic) {
    for (const type of Object.values(schema.getTypeMap())) {
      if (!isObjectType(type) || roots.has(type) || type.name.startsWith("__")) continue;
      resolvers[type.name] = Object.fromEntries(Object.values(type.getFields()).map((field) => [field.name, fieldResolver(type, field)]));
    }
  }
  return addResolversToSchema({ schema, resolvers, updateResolversInPlace: false });
}

export const mockStaffSchema = mockSchema(staffSchema, staffResolvers, true, { ...liveResolvers({ storeOf }).Subscription, ...conversations.Subscription, ...notificationSubscription });
export const mockAccountSchema = mockSchema(accountSchema, accountResolvers, false);
/** The portal of a company host (PILOT-F4): its public operations; every other one answers NOT_IMPLEMENTED. */
export const mockPortalSchema = mockSchema(portalSchema, portalResolvers({ storeOf, tenants: mockTenants, alphaId: TENANTS[0].id }), false);

/** A new example conversation in alpha, for e2e specs of the inbox (POST /mock/conversations). Returns its id. */
export function newMockConversation(kind: MockConversationKind): string {
  const alpha = mockTenants().find((tenant) => tenant.slug === "alpha")!;
  const id = addMockConversation(storeOf(alpha.id), kind);
  // As a new conversation of the widget does on the server: those who listen hear of it (PILOT-F7.D26).
  void mockLive().notify(alpha.id, CONVERSATION_TOPIC, { type: "conversation", id });
  return id;
}

/** A record that one e2e test makes for itself in alpha (POST /mock/records). See src/mocks/fresh.ts. */
export function newMockRecord<Kind extends FreshKind>(kind: Kind, input: Record<string, unknown>): ReturnType<(typeof FRESH_RECORDS)[Kind]> {
  const alpha = mockTenants().find((tenant) => tenant.slug === "alpha")!;
  return FRESH_RECORDS[kind](storeOf(alpha.id), input as never) as ReturnType<(typeof FRESH_RECORDS)[Kind]>;
}
