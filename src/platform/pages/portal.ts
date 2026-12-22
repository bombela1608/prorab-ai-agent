import type { TypedDocumentNode } from "@graphql-typed-document-node/core";
import { execute, GraphQLError, Kind, type OperationDefinitionNode } from "graphql";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { PORTAL_SIGN_IN_PATH } from "@/app/portal/paths";
import { mockEnabled, mockPortalCustomer, mockPortalSchema } from "@/mocks/api";
import { MOCK_PORTAL_SESSION_COOKIE } from "@/mocks/portal-customer";
import { cookieValue } from "@/platform/auth/request";
import type { RequestContext } from "@/platform/context";
import { FORWARDED_FOR_HEADER } from "@/platform/auth/request";
import { AppError } from "@/platform/errors";
import type { GraphQLContext } from "@/platform/graphql/context";
import { portalLimit } from "@/platform/graphql/portal/limit";
import { portalSchema } from "@/platform/graphql/portal/schema";
import { newId } from "@/platform/ids";
import { codeOf, failed } from "./index";

// Runs the operations of the portal pages (src/app/portal) in the same process, with the session of the signed-in
// customer if there is one. The company comes only from the host of the request, as on the portal endpoint. See "Page
// structure" in docs/ui/README.md.

/**
 * The headers of the request of the page that the resolvers read: the host names the company, the address counts, and
 * the cookie holds the customer's session.
 */
const PASSED_HEADERS = ["host", FORWARDED_FOR_HEADER, "cookie"];

/**
 * The signed-in customer of a page request on the host of their company, or null. In the mock, the session of
 * src/mocks/portal-customer.ts. On the server the customer's session comes with PILOT-B7 (#662, authenticatePortal); until
 * then a page has no customer. Cost: none in the mock.
 */
async function customerOf(request: Request): Promise<RequestContext | null> {
  if (mockEnabled()) return mockPortalCustomer.sessionOf(request, cookieValue(request, MOCK_PORTAL_SESSION_COOKIE));
  return null;
}

/** The root fields of a document, which the limit of the portal counts one by one, as on the endpoint. */
function rootFields(document: TypedDocumentNode<unknown, never>): number {
  const operation = document.definitions.find((definition): definition is OperationDefinitionNode => definition.kind === Kind.OPERATION_DEFINITION);
  return operation?.selectionSet.selections.length ?? 1;
}

/**
 * Runs a portal operation of a page or form of a company host. The public limit of the portal counts it as the
 * endpoint does. UNAUTHENTICATED opens the portal sign-in, NOT_FOUND shows "not found", RATE_LIMITED and others go to
 * error.tsx, INTERNAL is reported.
 * `idempotencyKey` is needed for a change. Cost: one upsert of rate_limit, and the operation itself.
 */
/** The request of the page as the portal resolvers see it: only the headers they read. */
async function pageRequest(): Promise<Request> {
  const incoming = await headers();
  const passed: Record<string, string> = {};
  for (const name of PASSED_HEADERS) {
    const value = incoming.get(name);
    if (value) passed[name] = value;
  }
  return new Request("http://internal/portal/graphql", { headers: passed });
}

/** True if a customer of the company of the host is signed in, for pages that show more after sign-in. */
export async function portalSignedIn(): Promise<boolean> {
  return (await customerOf(await pageRequest())) !== null;
}

export async function runPortalOperation<Result, Variables extends Record<string, unknown>>(
  document: TypedDocumentNode<Result, Variables>,
  variables: Variables,
  options: { idempotencyKey?: string } = {},
): Promise<Result> {
  const requestId = newId();
  const request = await pageRequest();
  // The mock has no rate_limit table; production and the real server count.
  if (!mockEnabled() && !(await portalLimit(request, rootFields(document as TypedDocumentNode<unknown, never>)))) {
    const limited = new AppError("RATE_LIMITED", "Too many requests. Try again in a minute.");
    return failed(new GraphQLError(limited.message, { originalError: limited }), requestId, undefined);
  }
  const contextValue: GraphQLContext = { requestId, request, session: await customerOf(request), idempotencyKey: options.idempotencyKey ?? null };
  const result = await execute({ schema: mockEnabled() ? mockPortalSchema : portalSchema, document, variableValues: variables, contextValue });
  const error = result.errors?.[0];
  // GraphQL makes objects without a prototype, which cannot be passed to client components. JSON makes them plain.
  if (!error) return JSON.parse(JSON.stringify(result.data)) as Result;
  // A page of a signed-in customer without a session opens the portal's own sign-in, not the staff one.
  if (codeOf(error) === "UNAUTHENTICATED") redirect(PORTAL_SIGN_IN_PATH);
  return failed(error, requestId, undefined);
}
