import storedOperations from "@/generated/graphql/operations.json";
import { mockAccountSchema, mockAuthenticate, mockCompanyOf, mockEnabled, mockPortalSchema, mockStaffSchema } from "@/mocks/api";
import { withRequestId, currentRequestId } from "@/platform/request";
import type { RequestContext } from "@/platform/context";
import { authenticateAccount } from "@/modules/identity/graphql";
import { authenticatePortal } from "@/modules/portal/sessions";
import { authenticateStaff } from "@/modules/team/access";
import { accountSchema } from "./account/schema";
import { portalSchema } from "./portal/schema";
import { PORTAL_MAX_DEPTH, PORTAL_MAX_FIELDS, portalLimit } from "./portal/limit";
import { createGraphQLServer } from "./server";
import { staffSchema } from "./staff/schema";

/** Paths of the GraphQL endpoints. See "Structure" in docs/milestones/README.md. */
export const STAFF_GRAPHQL_PATH = "/t/:slug/graphql";
export const ACCOUNT_GRAPHQL_PATH = "/account/graphql";
/** The route of the portal endpoint `{slug}.<platform>/graphql`, reached only through src/proxy.ts (PILOT-B4). */
export const PORTAL_GRAPHQL_PATH = "/portal/graphql";

/**
 * The company of a request to `/t/{slug}/graphql`. authenticateStaff already found it: a member's context belongs to the
 * company of the slug, and a login without access to it gets a context without company. So the slug is not looked up
 * twice (#142). The portal uses it too: authenticatePortal takes only a session of the company of the host.
 */
export async function companyOfStaffSession(_request: Request, session: RequestContext): Promise<string | null> {
  return session.tenantId || null;
}

// With MOCK_API=1 both endpoints answer from src/mocks, without a database. See docs/milestones/mvp/integration.md#mvp-i1-one-contract.
const mock = mockEnabled();
// Our pages send their operations by hash. In production nothing else runs; API keys come later (V1-B4).
const onlyStoredOperations = process.env.NODE_ENV === "production";

const staff = createGraphQLServer({
  schema: mock ? mockStaffSchema : staffSchema,
  endpoint: STAFF_GRAPHQL_PATH,
  authenticate: mock ? mockAuthenticate : authenticateStaff,
  companyOf: mock ? mockCompanyOf : companyOfStaffSession,
  storedOperations: storedOperations.staff,
  onlyStoredOperations,
});
const account = createGraphQLServer({
  schema: mock ? mockAccountSchema : accountSchema,
  endpoint: ACCOUNT_GRAPHQL_PATH,
  authenticate: mock ? mockAuthenticate : authenticateAccount,
  storedOperations: storedOperations.account,
  onlyStoredOperations,
});

// A customer signs in on the host of the company (PILOT-B7). authenticatePortal takes only a session of that company,
// so the company of a signed-in request is the company of the host. Its stored operations are those of src/app/portal
// (PILOT-F4). In production it refuses introspection as well, so its schema does not rest on the list of stored
// operations alone (#567); codegen, scripts/check-graphql.ts and the tests read the schema files in docs/api/graphql.
// The mock API answers the public operations of the portal, without customer sessions.
const portal = createGraphQLServer({
  schema: mock ? mockPortalSchema : portalSchema,
  endpoint: PORTAL_GRAPHQL_PATH,
  authenticate: mock ? async () => null : (request) => authenticatePortal(request),
  companyOf: companyOfStaffSession,
  storedOperations: storedOperations.portal,
  onlyStoredOperations,
  publicLimit: portalLimit,
  selectionLimit: { depth: PORTAL_MAX_DEPTH, fields: PORTAL_MAX_FIELDS },
  introspection: !onlyStoredOperations,
});

/** Route handler of the staff GraphQL endpoint. Only members of the company of the slug get answers. */
export const staffGraphQL = withRequestId((request: Request) =>
  staff.handleRequest(request, { requestId: currentRequestId() }),
);

/** Route handler of the account GraphQL endpoint. */
export const accountGraphQL = withRequestId((request: Request) =>
  account.handleRequest(request, { requestId: currentRequestId() }),
);

/**
 * Route handler of the portal GraphQL endpoint of a company host. Only POST: a GET carries the token of a link in its
 * address, and addresses reach the logs of the load balancer and of proxies on the way (#567).
 */
export const portalGraphQL = withRequestId((request: Request) =>
  request.method === "POST"
    ? portal.handleRequest(request, { requestId: currentRequestId() })
    : new Response(null, { status: 405, headers: { Allow: "POST" } }),
);
