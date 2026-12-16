import { withRequestId, currentRequestId } from "@/platform/request";
import { findCompany } from "@/platform/tenancy";
import { accountSchema } from "./account/schema";
import { createGraphQLServer, nobodySignedIn } from "./server";
import { staffSchema } from "./staff/schema";

/** Paths of the GraphQL endpoints. See "Structure" in docs/milestones/README.md. */
export const STAFF_GRAPHQL_PATH = "/t/:slug/graphql";
export const ACCOUNT_GRAPHQL_PATH = "/account/graphql";

/** Finds the company of `/t/{slug}/...`. */
export async function companyOfStaffAddress(request: Request): Promise<string | null> {
  const slug = new URL(request.url).pathname.split("/")[2];
  return slug ? ((await findCompany(decodeURIComponent(slug)))?.id ?? null) : null;
}

const staff = createGraphQLServer({
  schema: staffSchema,
  endpoint: STAFF_GRAPHQL_PATH,
  authenticate: nobodySignedIn,
  companyOf: companyOfStaffAddress,
});
const account = createGraphQLServer({ schema: accountSchema, endpoint: ACCOUNT_GRAPHQL_PATH, authenticate: nobodySignedIn });

/** Route handler of the staff GraphQL endpoint. The company of the slug is checked from MVP-B2 on. */
export const staffGraphQL = withRequestId((request: Request) =>
  staff.handleRequest(request, { requestId: currentRequestId() }),
);

/** Route handler of the account GraphQL endpoint. */
export const accountGraphQL = withRequestId((request: Request) =>
  account.handleRequest(request, { requestId: currentRequestId() }),
);
