import {
  GraphQLError,
  GraphQLObjectType,
  GraphQLSchema,
  Kind,
  NoSchemaIntrospectionCustomRule,
  type DefinitionNode,
  type DocumentNode,
  type ExecutionResult,
  type OperationDefinitionNode,
  type SelectionSetNode,
} from "graphql";
// A Yoga plugin, not a React hook; renamed so the hook rules of the linter do not apply.
import { Logger, type LogLevel } from "@graphql-hive/logger";
import { usePersistedOperations as persistedOperations } from "@graphql-yoga/plugin-persisted-operations";
import { createYoga, type Plugin } from "graphql-yoga";
import { IDEMPOTENCY_KEY_HEADER } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import { errorReporter } from "@/platform/error-reporter";
import { AppError, isAppError, type TopLevelCode } from "@/platform/errors";
import { isUuid, newId } from "@/platform/ids";
import { errorFields, log } from "@/platform/log";
import { currentRequestId } from "@/platform/request";
import { readOnlyScope } from "@/platform/tenancy";
import { t } from "@/ui/messages";
import type { GraphQLContext } from "./context";

/** Finds the signed-in person of a request. Returns null if nobody is signed in. */
export type Authenticate = (request: Request) => Promise<RequestContext | null>;

function topLevelError(code: TopLevelCode, message: string, requestId: string, cause?: unknown): GraphQLError {
  return new GraphQLError(message, { extensions: { code, requestId }, originalError: cause instanceof Error ? cause : undefined });
}

/** The access value of an operation that needs no sign-in. See docs/api/permissions.md. */
export const PUBLIC_ACCESS = "public";

/** The one operation of a document, or null when it has none or several. */
function onlyOperation(document: DocumentNode): OperationDefinitionNode | null {
  const operations = document.definitions.filter((definition): definition is OperationDefinitionNode => definition.kind === Kind.OPERATION_DEFINITION);
  return operations.length === 1 ? operations[0] : null;
}

// True if every field at the root of the operation is public, such as `invitation` of the account schema.
function onlyPublicFields(schema: GraphQLSchema, document: DocumentNode): boolean {
  const operation = onlyOperation(document);
  if (!operation) return false;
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

/** The root fields of a public operation, each alias on its own, without __typename. At least one. */
function rootFields(document: DocumentNode): number {
  const selections = onlyOperation(document)?.selectionSet.selections ?? [];
  return Math.max(1, selections.filter((selection) => selection.kind === Kind.FIELD && selection.name.value !== "__typename").length);
}

/**
 * Counts the public operations of a request, one for each root field (aliases too), and says whether they are still
 * within the limit.
 */
export type PublicLimit = (request: Request, operations: number) => Promise<boolean>;

/** The largest request an endpoint takes: depth of the selections and number of fields, fragments counted where spread. */
export interface SelectionLimit {
  depth: number;
  fields: number;
}

/**
 * Whether a document is within the limit. Walks the operation with its fragments spread and stops at the first step
 * past the limit, so a document of many spreads costs no more than the limit. Runs after validation, which refuses
 * cycles of fragments.
 */
export function withinSelectionLimit(document: DocumentNode, limit: SelectionLimit): boolean {
  const fragments = new Map<string, SelectionSetNode>();
  for (const definition of document.definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION) fragments.set(definition.name.value, definition.selectionSet);
  }
  let fields = 0;
  const walk = (set: SelectionSetNode, depth: number): boolean => {
    for (const selection of set.selections) {
      if (selection.kind === Kind.FIELD) {
        if (++fields > limit.fields || depth > limit.depth) return false;
        if (selection.selectionSet && !walk(selection.selectionSet, depth + 1)) return false;
      } else {
        const inner = selection.kind === Kind.INLINE_FRAGMENT ? selection.selectionSet : fragments.get(selection.name.value);
        if (inner && !walk(inner, depth)) return false;
      }
    }
    return true;
  };
  return document.definitions.every((definition) => definition.kind !== Kind.OPERATION_DEFINITION || walk(definition.selectionSet, 1));
}

/** The reason of the refusal of every change of a demo session (PILOT-B11), as in docs/api/README.md#reasons. */
export const DEMO_REASON = "demo";

/**
 * The schema with every mutation replaced by the refusal READ_ONLY with `demo`, for a demo session. Every payload has
 * `errors` and only nullable other fields, so the answer has the form that the page expects. No resolver of a change
 * runs, and the fields take no arguments, so the refusal comes before the permission and the input.
 */
export function demoRefusalSchema(schema: GraphQLSchema): GraphQLSchema {
  const mutation = schema.getMutationType();
  if (!mutation) return schema;
  const config = mutation.toConfig();
  const refusal = () => ({ errors: [{ code: "READ_ONLY", reason: DEMO_REASON, message: t("errors.demo"), field: null, details: null }] });
  const refused = new GraphQLObjectType({
    ...config,
    fields: Object.fromEntries(Object.entries(config.fields).map(([name, field]) => [name, { ...field, args: {}, resolve: refusal }])),
  });
  const schemaConfig = schema.toConfig();
  return new GraphQLSchema({ ...schemaConfig, mutation: refused, types: schemaConfig.types.map((type) => (type === mutation ? refused : type)) });
}

/**
 * The mutation without its variables and the arguments of its root fields, for demoRefusalSchema. So no input is read,
 * and a missing or wrong value cannot answer VALIDATION in place of READ_ONLY.
 */
export function withoutInput(document: DocumentNode): DocumentNode {
  return {
    ...document,
    definitions: document.definitions.map((definition) =>
      definition.kind === Kind.OPERATION_DEFINITION && definition.operation === "mutation"
        ? {
            ...definition,
            variableDefinitions: [],
            selectionSet: {
              ...definition.selectionSet,
              selections: definition.selectionSet.selections.map((selection) => (selection.kind === Kind.FIELD ? { ...selection, arguments: [] } : selection)),
            },
          }
        : definition,
    ),
  };
}

/** Runs each step of a stream inside readOnlyScope, so the events of a subscription of a demo session read as app_demo. */
function readOnlyStream<T>(stream: AsyncIterable<T>): AsyncIterableIterator<T> {
  const iterator = stream[Symbol.asyncIterator]();
  const wrapped: AsyncIterableIterator<T> = {
    next: () => readOnlyScope(() => iterator.next()),
    return: (value?: unknown) => (iterator.return ? readOnlyScope(() => iterator.return!(value)) : Promise.resolve({ done: true, value: undefined as T })),
    throw: (error?: unknown) => (iterator.throw ? readOnlyScope(() => iterator.throw!(error)) : Promise.reject(error)),
    [Symbol.asyncIterator]: () => wrapped,
  };
  return wrapped;
}

const isAsyncIterable = (value: unknown): value is AsyncIterable<unknown> =>
  typeof value === "object" && value !== null && Symbol.asyncIterator in value;

// Refuses every operation without a session, except public ones, of another company than the session, and every mutation without an Idempotency-Key.
function accessRules(publicLimit?: PublicLimit): Plugin<GraphQLContext> {
  const refusals = new WeakMap<GraphQLSchema, GraphQLSchema>();
  const refusalOf = (schema: GraphQLSchema) => {
    let refused = refusals.get(schema);
    if (!refused) refusals.set(schema, (refused = demoRefusalSchema(schema)));
    return refused;
  };
  return {
    async onExecute({ args, executeFn, setExecuteFn, setResultAndStopExecution }) {
      const context = args.contextValue;
      if (!context.session && onlyPublicFields(args.schema, args.document as DocumentNode)) {
        if (publicLimit && !(await publicLimit(context.request, rootFields(args.document as DocumentNode)))) {
          setResultAndStopExecution({ errors: [topLevelError("RATE_LIMITED", "Too many requests. Try again in a minute.", context.requestId)] });
        }
        return;
      }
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
      const demo = context.session.demo;
      if (demo) {
        if (demo.retryAfter !== null) {
          setResultAndStopExecution({ errors: [topLevelError("RATE_LIMITED", "Too many requests. Try again in a minute.", context.requestId)] });
          return;
        }
        // Read-only before every other check, so a change of a demo session runs no resolver and reads no input.
        if (isMutation) {
          setExecuteFn((execution) =>
            executeFn({ ...execution, schema: refusalOf(execution.schema), document: withoutInput(execution.document), variableValues: {} }),
          );
          return;
        }
        setExecuteFn((execution) => readOnlyScope(() => executeFn(execution)));
        return;
      }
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
    onSubscribe({ args, subscribeFn, setSubscribeFn, setResultAndStopExecution }) {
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
        return;
      }
      if (context.session.demo) {
        setSubscribeFn(async (subscription) => {
          const result = await readOnlyScope(() => subscribeFn(subscription));
          return isAsyncIterable(result) ? readOnlyStream(result) : (result as ExecutionResult);
        });
      }
    },
  };
}

// Gives errors of the query itself, such as an unknown field, the code VALIDATION and the request id.
function queryMistakes(selectionLimit?: SelectionLimit): Plugin<GraphQLContext> {
  const asValidation = (error: Error) =>
    topLevelError("VALIDATION", error.message, currentRequestId() ?? "");
  return {
    onParse() {
      return ({ result, replaceParseResult }) => {
        if (result instanceof GraphQLError) replaceParseResult(asValidation(result));
      };
    },
    onValidate({ params }) {
      return ({ result, setResult }) => {
        if (result.length > 0) setResult(result.map(asValidation));
        else if (selectionLimit && !withinSelectionLimit(params.documentAST, selectionLimit)) {
          setResult([asValidation(new Error(`The request is too large: at most ${selectionLimit.depth} levels and ${selectionLimit.fields} fields.`))]);
        }
      };
    },
  };
}

/**
 * Refuses `__schema` and `__type` with VALIDATION; `__typename` stays. For an endpoint whose schema strangers need not
 * read (#567). Cost: one more rule in the validation of a request, which Yoga keeps per document text.
 */
function noIntrospection(): Plugin<GraphQLContext> {
  return {
    onValidate({ addValidationRule }) {
      addValidationRule(NoSchemaIntrospectionCustomRule);
    },
  };
}

function withoutMessage(value: unknown): unknown {
  if (value instanceof Error) return errorFields(value);
  if (typeof value !== "object" || value === null || typeof (value as { message?: unknown }).message !== "string") return value;
  const error = value as { name?: unknown; class?: unknown; code?: unknown; path?: unknown; extensions?: { code?: unknown } };
  const name = error.name ?? error.class;
  const code = error.extensions?.code ?? error.code;
  return { errorName: typeof name === "string" ? name : "Error", errorCode: typeof code === "string" ? code : undefined, path: error.path };
}

/**
 * Yoga's own lines, such as "Request processed", written by log(): one JSON line each. Yoga's default logger printed a
 * request over several coloured lines, and CloudWatch kept each line as its own event. An error in the fields is
 * written by name, code and path only, as errorFields() does, because its message can hold personal data, such as a
 * value of the variables in a VALIDATION error. Yoga gives an error already turned into a plain object.
 */
export const yogaLogger = new Logger({
  level: "info",
  writers: [
    {
      write(level: LogLevel, attrs, message) {
        const fields: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(attrs ?? {})) fields[key] = withoutMessage(value);
        log[level === "trace" ? "debug" : level](message ?? "GraphQL server", fields);
      },
    },
  ],
});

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
  /** Counts each public operation of a request without a session, such as per address; false refuses it. */
  publicLimit?: PublicLimit;
  /** The largest request the endpoint takes, for public endpoints whose requests anybody can write. */
  selectionLimit?: SelectionLimit;
  /** False refuses introspection of the schema, such as on the portal in production. True by default. */
  introspection?: boolean;
}) {
  const stored = options.storedOperations ?? {};
  return createYoga<{ requestId?: string }, GraphQLContext>({
    schema: options.schema,
    graphqlEndpoint: options.endpoint,
    graphiql: false,
    landingPage: false,
    logging: yogaLogger,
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
      accessRules(options.publicLimit),
      queryMistakes(options.selectionLimit),
      ...(options.introspection === false ? [noIntrospection()] : []),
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
