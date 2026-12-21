import storedOperations from "@/generated/graphql/operations.json";
import { mockAccountSchema, mockAuthenticate, mockCompanyOf, mockEnabled, mockPortalSchema, mockStaffSchema } from "@/mocks/api";
import { withRequestId, currentRequestId } from "@/platform/request";
import type { RequestContext } from "@/platform/context";
import { authenticateAccount } from "@/modules/identity/graphql";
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
 * twice (#142).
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

// Customers have no sessions before PILOT-B7, so the portal answers only its public operations; the others answer
// UNAUTHENTICATED. Its stored operations are those of src/app/portal (PILOT-F4).
const portal = createGraphQLServer({
  schema: mock ? mockPortalSchema : portalSchema,
  endpoint: PORTAL_GRAPHQL_PATH,
  authenticate: async () => null,
  storedOperations: storedOperations.portal,
  onlyStoredOperations,
  publicLimit: portalLimit,
  selectionLimit: { depth: PORTAL_MAX_DEPTH, fields: PORTAL_MAX_FIELDS },
});

/** Route handler of the staff GraphQL endpoint. Only members of the company of the slug get answers. */
export const staffGraphQL = withRequestId((request: Request) =>
  staff.handleRequest(request, { requestId: currentRequestId() }),
);

/** Route handler of the account GraphQL endpoint. */
export const accountGraphQL = withRequestId((request: Request) =>
  account.handleRequest(request, { requestId: currentRequestId() }),
);

/** Route handler of the portal GraphQL endpoint of a company host. */
export const portalGraphQL = withRequestId((request: Request) =>
  portal.handleRequest(request, { requestId: currentRequestId() }),
);
