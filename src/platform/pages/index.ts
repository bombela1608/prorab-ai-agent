import type { TypedDocumentNode } from "@graphql-typed-document-node/core";
import { accountContext } from "@/modules/identity/graphql";
import { staffOfToken } from "@/modules/team/access";
import { SESSION_COOKIE } from "@/modules/identity/rules";
import { sessionOfToken } from "@/modules/identity/sessions";
import { execute, GraphQLError, type GraphQLSchema } from "graphql";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { MOCK_ERROR_HEADER, MOCK_SESSION_COOKIE, mockAccountSchema, mockEnabled, mockSessionOf, mockStaffSchema } from "@/mocks/api";
import { mockPortalSchema } from "@/mocks/portal";
import { FORWARDED_FOR_HEADER } from "@/platform/auth/request";
import type { RequestContext } from "@/platform/context";
import { errorReporter } from "@/platform/error-reporter";
import { AppError, isAppError, type TopLevelCode } from "@/platform/errors";
import { accountSchema } from "@/platform/graphql/account/schema";
import { portalSchema } from "@/platform/graphql/portal/schema";
import type { GraphQLContext } from "@/platform/graphql/context";
import { staffSchema } from "@/platform/graphql/staff/schema";
import { newId } from "@/platform/ids";
import { log } from "@/platform/log";
import { readOnlyScope } from "@/platform/tenancy";
import { pageFailure } from "./failure";
import { RETURN_TO_HEADER, signInHref } from "./return-to";

// Helpers of the server components of the staff app: who is signed in, and running an operation in the same process.
// See "Page structure" in docs/ui/README.md.

/** What a page knows after requireStaff. */
export interface StaffContext {
  slug: string;
  session: RequestContext;
}

/** An operation failed for a reason that the person cannot fix. The digest is the reference number that error.tsx shows. */
export class OperationError extends Error {
  readonly digest: string;
  constructor(
    readonly code: TopLevelCode,
    message: string,
    readonly requestId: string,
  ) {
    super(message);
    this.name = "OperationError";
    this.digest = requestId;
  }
}

async function returnTo(): Promise<string | null> {
  return (await headers()).get(RETURN_TO_HEADER);
}

/** Opens sign-in and leads back to this page afterwards. */
export async function redirectToSignIn(): Promise<never> {
  redirect(signInHref(await returnTo()));
}

/**
 * Returns the signed-in person of the company `slug`. Without a session sign-in opens.
 * An unknown company, a company of others and a missing permission all answer "not found", so the address reveals nothing.
 * Cost: one system transaction for the session and the company by slug, and one company transaction for the membership
 * with its role (staffOfToken), once per page load: the layout and the page share them (#142). The shell's `me` comes
 * from the same reads (#359).
 */
export async function requireStaff(slug: string, permission?: string): Promise<StaffContext> {
  const context = await staffOfRequest(slug);
  if (permission && !context.session.can(permission)) notFound();
  return context;
}

// React's cache() keeps the answer for one request of a page, so the layout and the page look the session up once.
const staffOfRequest = cache(async (slug: string): Promise<StaffContext> => {
  const requestId = newId();
  let session: RequestContext | null = null;
  if (mockEnabled()) {
    const sessionId = (await cookies()).get(MOCK_SESSION_COOKIE)?.value;
    if (!mockSessionOf(sessionId, null, requestId)) return redirectToSignIn();
    session = mockSessionOf(sessionId, slug, requestId);
    if (!session) notFound();
  } else {
    const found = await staffOfToken((await cookies()).get(SESSION_COOKIE)?.value, slug, requestId);
    if (!found.session) return redirectToSignIn();
    session = found.context;
    if (!session) notFound();
  }
  return { slug, session };
});

/**
 * Returns the signed-in login for the pages under /account. Without a session sign-in opens and leads back.
 * Cost: the session, one short transaction.
 */
export async function requireAccount(): Promise<StaffContext> {
  return (await currentAccount()) ?? redirectToSignIn();
}

/** The signed-in login, or null. Sign-in and sign-up use it to send a signed-in person on. */
export async function currentAccount(): Promise<StaffContext | null> {
  if (!mockEnabled()) {
    const session = await sessionOfToken((await cookies()).get(SESSION_COOKIE)?.value);
    const context = accountContext(session, newId());
    return context ? { slug: "", session: context } : null;
  }
  const session = mockSessionOf((await cookies()).get(MOCK_SESSION_COOKIE)?.value, null);
  return session ? { slug: "", session } : null;
}

/** The reads that the operations of one page load share (onceForPage). React's cache() keeps one map per request. */
const readsOfPage = cache((): Map<string, Promise<unknown>> => new Map());

function schemaOf(surface: "staff" | "account"): GraphQLSchema {
  if (mockEnabled()) return surface === "staff" ? mockStaffSchema : mockAccountSchema;
  return surface === "staff" ? staffSchema : accountSchema;
}

function codeOf(error: GraphQLError): TopLevelCode {
  const original = error.originalError;
  if (isAppError(original)) return original.code;
  if (!original || original instanceof GraphQLError) return "VALIDATION";
  return "INTERNAL";
}

/**
 * Runs a query of a page in the same process, as the signed-in person.
 * UNAUTHENTICATED opens sign-in, NOT_FOUND and FORBIDDEN show "not found", every other error goes to error.tsx with a reference.
 */
export async function runOperation<Result, Variables extends Record<string, unknown>>(
  context: StaffContext,
  document: TypedDocumentNode<Result, Variables>,
  variables: Variables,
  options: { surface?: "staff" | "account" } = {},
): Promise<Result> {
  const requestId = newId();
  const incoming = await headers();
  const request = new Request(`http://internal/t/${encodeURIComponent(context.slug)}/graphql`, {
    headers: mockEnabled() && incoming.get(MOCK_ERROR_HEADER) ? { [MOCK_ERROR_HEADER]: incoming.get(MOCK_ERROR_HEADER)! } : {},
  });
  // The account surface acts as the login, not as its membership in the company of the page, as /account/graphql does
  // (found by MVP-I2: the company layout loads the account of the person).
  const access = context.session.access;
  const session: RequestContext =
    (options.surface === "account" && access && accountContext({ id: context.session.sessionId ?? null, userId: access.userId }, requestId)) ||
    { ...context.session, requestId };
  const contextValue: GraphQLContext = {
    requestId,
    request,
    session,
    companyId: context.session.tenantId,
    idempotencyKey: null,
    pageReads: readsOfPage(),
  };
  const run = () => execute({ schema: schemaOf(options.surface ?? "staff"), document, variableValues: variables, contextValue });
  // A demo session reads as app_demo, as on the GraphQL endpoints (PILOT-B11).
  const result = await (context.session.demo ? readOnlyScope(run) : run());
  const error = result.errors?.[0];
  // GraphQL makes objects without a prototype, which cannot be passed to client components. JSON makes them plain.
  if (!error) return JSON.parse(JSON.stringify(result.data)) as Result;

  return failed(error, requestId, context.session.tenantId);
}

/**
 * Runs a public operation of a page, such as `invitation`, without a session. Errors are handled as in runOperation:
 * NOT_FOUND shows "not found", RATE_LIMITED its own text, and only INTERNAL is reported (#142).
 * Cost: the operation itself.
 */
export async function runPublicOperation<Result, Variables extends Record<string, unknown>>(
  document: TypedDocumentNode<Result, Variables>,
  variables: Variables,
  options: { surface?: "staff" | "account" } = {},
): Promise<Result> {
  const requestId = newId();
  const contextValue: GraphQLContext = { requestId, request: new Request("http://internal/account/graphql"), session: null, idempotencyKey: null };
  const result = await execute({ schema: schemaOf(options.surface ?? "account"), document, variableValues: variables, contextValue });
  const error = result.errors?.[0];
  if (!error) return JSON.parse(JSON.stringify(result.data)) as Result;
  return failed(error, requestId, undefined);
}

/** The headers of the page request that the portal operations read: the host names the company, and the address of the customer is stored with an acceptance. */
const PORTAL_REQUEST_HEADERS = ["host", FORWARDED_FOR_HEADER];

/**
 * Runs an operation of a portal page, such as the quote of a link, as the portal endpoint of the company host would, in
 * the same process and without a session. The company comes from the host of the page request (PILOT-F4.5). A mutation
 * takes the idempotency key that its form sent, so sending the form twice changes nothing twice. Errors are handled as
 * in runOperation. Cost: the operation itself.
 */
export async function runPortalOperation<Result, Variables extends Record<string, unknown>>(
  document: TypedDocumentNode<Result, Variables>,
  variables: Variables,
  options: { idempotencyKey?: string } = {},
): Promise<Result> {
  const requestId = newId();
  const incoming = await headers();
  const forwarded = PORTAL_REQUEST_HEADERS.flatMap((name) => {
    const value = incoming.get(name);
    return value ? [[name, value] as [string, string]] : [];
  });
  const request = new Request("http://internal/portal/graphql", { headers: forwarded });
  const contextValue: GraphQLContext = { requestId, request, session: null, idempotencyKey: options.idempotencyKey ?? null };
  const result = await execute({ schema: mockEnabled() ? mockPortalSchema : portalSchema, document, variableValues: variables, contextValue });
  const error = result.errors?.[0];
  if (!error) return JSON.parse(JSON.stringify(result.data)) as Result;
  return failed(error, requestId, undefined);
}

async function failed(error: GraphQLError, requestId: string, tenantId: string | undefined): Promise<never> {
  const code = codeOf(error);
  const failure = pageFailure(code);
  if (failure === "sign-in") return redirectToSignIn();
  if (failure === "not-found") notFound();
  if (failure === "report") {
    errorReporter().report(new AppError("INTERNAL", "A page operation failed", { cause: error.originalError ?? error }), { requestId, tenantId });
  } else {
    log.warn("page operation refused", { requestId, code, message: error.message });
  }
  throw new OperationError(code, failure === "report" ? "Something went wrong." : error.message, requestId);
}
