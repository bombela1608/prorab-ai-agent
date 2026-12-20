import { GraphQLError, Kind, type DefinitionNode, type DocumentNode, type GraphQLSchema, type OperationDefinitionNode } from "graphql";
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

function topLevelError(code: TopLevelCode, message: string, requestId: string, cause?: unknown): GraphQLError {
  return new GraphQLError(message, { extensions: { code, requestId }, originalError: cause instanceof Error ? cause : undefined });
}

/** The access value of an operation that needs no sign-in. See docs/api/permissions.md. */
export const PUBLIC_ACCESS = "public";

// True if every field at the root of the operation is public, such as `invitation` of the account schema.
function onlyPublicFields(schema: GraphQLSchema, document: DocumentNode): boolean {
  const operations = document.definitions.filter((definition): definition is OperationDefinitionNode => definition.kind === Kind.OPERATION_DEFINITION);
  if (operations.length !== 1) return false;
  const [operation] = operations;
  const root = schema.getRootType(operation.operation);
  if (!root) return false;
  const fields = root.getFields();
  return operation.selectionSet.selections.every((selection) => {
    if (selection.kind !== Kind.FIELD) return false;
    if (selection.name.value === "__typename") return true;
    const directives = fields[selection.name.value]?.extensions?.directives as { auth?: { permission?: string } } | undefined;
    return directives?.auth?.permission === PUBLIC_ACCESS;
  });
}

// Refuses every operation without a session, except public ones, of another company than the session, and every mutation without an Idempotency-Key.
function accessRules(): Plugin<GraphQLContext> {
  return {
    onExecute({ args, setResultAndStopExecution }) {
      const context = args.contextValue;
      if (!context.session && onlyPublicFields(args.schema, args.document as DocumentNode)) return;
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
      const context = args.contextValue;
      if (!context.session) {
        setResultAndStopExecution({
          errors: [topLevelError("UNAUTHENTICATED", "Sign in first.", context.requestId)],
        });
        return;
      }
      // As for a query: another company answers as an unknown one (#142).
      if (context.companyId !== undefined && context.companyId !== context.session.tenantId) {
        setResultAndStopExecution({ errors: [topLevelError("NOT_FOUND", "No company here.", context.requestId)] });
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
  /**
   * Finds the id of the company in the address, such as the slug of `/t/:slug/graphql`, for a signed-in person. Null
   * for an unknown company. It gets the session that `authenticate` found, which may already know the company.
   */
  companyOf?: (request: Request, session: RequestContext) => Promise<string | null>;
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
      const id = requestId ?? currentRequestId() ?? newId();
      // The session carries the id of this request, so commands write it into the audit log and errors name it.
      const authenticated = await options.authenticate(request);
      const session = authenticated ? { ...authenticated, requestId: id } : null;
      return {
        requestId: id,
        request,
        session,
        // Looked up only for a signed-in person, so the address alone reveals nothing.
        companyId: session && options.companyOf ? await options.companyOf(request, session) : undefined,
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
