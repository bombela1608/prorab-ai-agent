import type { GraphQLResolveInfo, GraphQLSchema } from "graphql";
import { notImplemented } from "@/platform/errors";

/** Resolver of a field that reads the property of the same name. */
export function get(name: string) {
  return (parent: Record<string, unknown>) => parent[name] as never;
}

/** Marks the resolvers of notBuilt, so that each schema can tell its own operations that are not built. */
const NOT_BUILT_MARK = Symbol("notBuilt");

function marked<T extends object>(resolver: T): T {
  return Object.assign(resolver, { [NOT_BUILT_MARK]: true });
}

/** Resolver of an operation that is not built yet. It answers with the top-level error NOT_IMPLEMENTED. */
export function notBuilt(operation: string) {
  return marked((): never => {
    throw notImplemented(operation);
  });
}

/** Subscription that is not built yet. */
export function notBuiltSubscription(operation: string) {
  return marked((): AsyncIterable<never> => {
    throw notImplemented(operation);
  });
}

/**
 * The root fields of a schema that answer NOT_IMPLEMENTED. Per schema, because two schemas can have an operation of the
 * same name, such as `invoices` for staff and for customers. scripts/check-graphql.ts reads it.
 */
export function notBuiltFields(schema: GraphQLSchema): Set<string> {
  const names = new Set<string>();
  for (const root of [schema.getQueryType(), schema.getMutationType(), schema.getSubscriptionType()]) {
    for (const field of Object.values(root?.getFields() ?? {})) {
      const resolvers = [field.resolve, field.subscribe] as (object | undefined)[];
      if (resolvers.some((resolver) => resolver && NOT_BUILT_MARK in resolver)) names.add(field.name);
    }
  }
  return names;
}

/** Finds the GraphQL type of a value that names it in `__typename`. */
export function typeName(value: unknown): string {
  return (value as { __typename: string }).__typename;
}

/** The fields of a list that need no rows. */
const COUNT_FIELDS = new Set(["totalCount", "__typename"]);

/**
 * Whether the query asks a list only for its `totalCount`, as the numbers on the views do. Its resolver can then skip
 * reading the rows (#359). A fragment or anything else counts as asking for rows.
 */
export function asksOnlyCount(info: GraphQLResolveInfo | undefined): boolean {
  if (!info) return false;
  return info.fieldNodes.every((node) => node.selectionSet?.selections.every((selection) => selection.kind === "Field" && COUNT_FIELDS.has(selection.name.value)) ?? false);
}
