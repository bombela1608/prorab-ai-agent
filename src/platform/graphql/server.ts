import { GraphQLError, Kind, type DefinitionNode, type DocumentNode, type GraphQLSchema } from "graphql";
// A Yoga plugin, not a React hook; renamed so the hook rules of the linter do not apply.
import { usePersistedOperations as persistedOperations } from "@graphql-yoga/plugin-persisted-operations";
import { createYoga, type Plugin } from "graphql-yoga";
import { IDEMPOTENCY_KEY_HEADER } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import { errorReporter } from "@/platform/error-reporter";
import { AppError, isAppError, type TopLevelCode } from "@/platform/errors";
import { isUuid, newId } from "@/platform/ids";
import { currentRequestId } from "@/platform/request";
import type { GraphQLContext } from "./context";

/** Finds the signed-in person of a request. Returns null if nobody is signed in. */
export type Authenticate = (request: Request) => Promise<RequestContext | null>;

/** Nobody can sign in before MVP-B4, so every operation over HTTP answers UNAUTHENTICATED. */
export const nobodySignedIn: Authenticate = async () => null;

function topLevelError(code: TopLevelCode, message: string, requestId: string, cause?: unknown): GraphQLError {
  return new GraphQLError(message, { extensions: { code, requestId }, originalError: cause instanceof Error ? cause : undefined });
}

// Refuses every operation without a session, of another company than the session, and every mutation without an Idempotency-Key.
function accessRules(): Plugin<GraphQLContext> {
  return {
    onExecute({ args, setResultAndStopExecution }) {
      const context = args.contextValue;
      if (!context.session) {
        setResultAndStopExecution({
          errors: [topLevelError("UNAUTHENTICATED", "Sign in first.", context.requestId)],
        });
        return;
      }
      // "Unknown company" and "company without access" get the same answer. See docs/multi-tenancy.md#finding-the-company.
      if (context.companyId !== undefined && context.companyId !== context.session.tenantId) {
        setResultAndStopExecution({ errors: [topLevelError("NOT_FOUND", "No company here.", context.requestId)] });
        return;
      }
      const isMutation = (args.document as DocumentNode).definitions.some(
        (definition: DefinitionNode) => definition.kind === Kind.OPERATION_DEFINITION && definition.operation === "mutation",
      );
      if (isMutation && !(context.idempotencyKey && isUuid(context.idempotencyKey))) {
        setResultAndStopExecution({
          errors: [
            topLevelError(
              "VALIDATION",
              `A change needs the header ${IDEMPOTENCY_KEY_HEADER} with a UUID.`,
              context.requestId,
            ),
          ],
        });
      }
    },
    onSubscribe({ args, setResultAndStopExecution }) {
      if (!args.contextValue.session) {
        setResultAndStopExecution({
          errors: [topLevelError("UNAUTHENTICATED", "Sign in first.", args.contextValue.requestId)],
        });
      }
    },
  };
}

// Gives errors of the query itself, such as an unknown field, the code VALIDATION and the request id.
function queryMistakes(): Plugin<GraphQLContext> {
  const asValidation = (error: Error) =>
    topLevelError("VALIDATION", error.message, currentRequestId() ?? "");
  return {
    onParse() {
      return ({ result, replaceParseResult }) => {
        if (result instanceof GraphQLError) replaceParseResult(asValidation(result));
      };
    },
    onValidate() {
      return ({ result, setResult }) => {
        if (result.length > 0) setResult(result.map(asValidation));
      };
    },
  };
}

/**
 * Makes one GraphQL endpoint. Errors follow docs/api/README.md#graphql-conventions:
 * each top-level error has `extensions.code` and `extensions.requestId`, and INTERNAL never shows details.
 */
export function createGraphQLServer(options: {
  schema: GraphQLSchema;
  /** Path of the endpoint, such as `/t/:slug/graphql`. */
  endpoint: string;
  authenticate: Authenticate;
  /** Finds the id of the company in the address, such as the slug of `/t/:slug/graphql`. Null for an unknown company. */
  companyOf?: (request: Request) => Promise<string | null>;
  /** The stored operations of our pages by SHA-256, from scripts/operations.ts. A request may name one by its hash. */
  storedOperations?: Record<string, string>;
  /** True in production: only stored operations run. See "Our own apps" in docs/api/README.md#graphql-conventions. */
  onlyStoredOperations?: boolean;
}) {
  const stored = options.storedOperations ?? {};
  return createYoga<{ requestId?: string }, GraphQLContext>({
    schema: options.schema,
    graphqlEndpoint: options.endpoint,
    graphiql: false,
    landingPage: false,
    async context({ request, requestId }) {
      const session = await options.authenticate(request);
      return {
        requestId: requestId ?? currentRequestId() ?? newId(),
        request,
        session,
        // Looked up only for a signed-in person, so the address alone reveals nothing. Cost: one query by slug.
        companyId: session && options.companyOf ? await options.companyOf(request) : undefined,
        idempotencyKey: request.headers.get(IDEMPOTENCY_KEY_HEADER),
      };
    },
    plugins: [
      persistedOperations<GraphQLContext>({
        getPersistedOperation: (hash) => stored[hash] ?? null,
        allowArbitraryOperations: !options.onlyStoredOperations,
        customErrors: {
          notFound: { message: "PersistedQueryNotFound", extensions: { code: "VALIDATION" } },
          persistedQueryOnly: { message: "Only the stored operations of our pages are accepted.", extensions: { code: "VALIDATION" } },
          keyNotFound: { message: "The request names no stored operation.", extensions: { code: "VALIDATION" } },
        },
      }),
      accessRules(),
      queryMistakes(),
    ],
    maskedErrors: {
      maskError(error) {
        const requestId = currentRequestId() ?? "";
        const graphQLError = error instanceof GraphQLError ? error : undefined;
        const original = graphQLError?.originalError ?? error;

        if (graphQLError?.extensions?.code && graphQLError.extensions.requestId !== undefined) return graphQLError;
        if (isAppError(original) && original.code !== "INTERNAL") {
          return topLevelError(original.code, original.message, requestId, original);
        }
        // An error of the query or its variables, such as an unknown field or a missing value, is the caller's mistake.
        if (graphQLError && (!graphQLError.originalError || graphQLError.originalError instanceof GraphQLError)) {
          return topLevelError("VALIDATION", graphQLError.message, requestId);
        }
        errorReporter().report(original instanceof AppError ? original : new AppError("INTERNAL", "Unexpected error", { cause: original }), {
          requestId,
          tenantId: undefined,
        });
        return topLevelError("INTERNAL", "Something went wrong. Give this reference to support.", requestId);
      },
    },
  });
}
