import { notImplemented } from "@/platform/errors";

/** Resolver of a field that reads the property of the same name. */
export function get(name: string) {
  return (parent: Record<string, unknown>) => parent[name] as never;
}

/** The root fields that answer NOT_IMPLEMENTED, filled when the schemas are built. scripts/check-graphql.ts reads it. */
export const NOT_BUILT = new Set<string>();

/** Resolver of an operation that is not built yet. It answers with the top-level error NOT_IMPLEMENTED. */
export function notBuilt(operation: string) {
  NOT_BUILT.add(operation);
  return (): never => {
    throw notImplemented(operation);
  };
}

/** Subscription that is not built yet. */
export function notBuiltSubscription(operation: string) {
  NOT_BUILT.add(operation);
  return (): AsyncIterable<never> => {
    throw notImplemented(operation);
  };
}

/** Finds the GraphQL type of a value that names it in `__typename`. */
export function typeName(value: unknown): string {
  return (value as { __typename: string }).__typename;
}
