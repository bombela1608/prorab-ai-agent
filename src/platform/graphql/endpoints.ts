import storedOperations from "@/generated/graphql/operations.json";
import { mockAccountSchema, mockAuthenticate, mockCompanyOf, mockEnabled, mockStaffSchema } from "@/mocks/api";
import { withRequestId, currentRequestId } from "@/platform/request";
import { findCompany } from "@/platform/tenancy";
import { authenticateAccount } from "@/modules/identity/graphql";
import { authenticateStaff } from "@/modules/team/access";
import { accountSchema } from "./account/schema";
import { createGraphQLServer } from "./server";
import { staffSchema } from "./staff/schema";

/** Paths of the GraphQL endpoints. See "Structure" in docs/milestones/README.md. */
export const STAFF_GRAPHQL_PATH = "/t/:slug/graphql";
export const ACCOUNT_GRAPHQL_PATH = "/account/graphql";

/** Finds the company of `/t/{slug}/...`. */
export async function companyOfStaffAddress(request: Request): Promise<string | null> {
  const slug = new URL(request.url).pathname.split("/")[2];
  return slug ? ((await findCompany(decodeURIComponent(slug)))?.id ?? null) : null;
}

// With MOCK_API=1 both endpoints answer from src/mocks, without a database. See docs/milestones/mvp/integration.md#mvp-i1-one-contract.
const mock = mockEnabled();
// Our pages send their operations by hash. In production nothing else runs; API keys come later (V1-B4).
const onlyStoredOperations = process.env.NODE_ENV === "production";

const staff = createGraphQLServer({
  schema: mock ? mockStaffSchema : staffSchema,
  endpoint: STAFF_GRAPHQL_PATH,
  authenticate: mock ? mockAuthenticate : authenticateStaff,
  companyOf: mock ? mockCompanyOf : companyOfStaffAddress,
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

/** Route handler of the staff GraphQL endpoint. The company of the slug is checked from MVP-B2 on. */
export const staffGraphQL = withRequestId((request: Request) =>
  staff.handleRequest(request, { requestId: currentRequestId() }),
);

/** Route handler of the account GraphQL endpoint. */
export const accountGraphQL = withRequestId((request: Request) =>
  account.handleRequest(request, { requestId: currentRequestId() }),
);
