import SchemaBuilder from "@pothos/core";
import type { GraphQLContext } from "../context";
import type { JsonValue } from "../scalars";
import { DateTimeScalar, JSONScalar, URLScalar } from "../scalars";

/** Builder of the account schema: docs/api/graphql/account.graphql. */
export const builder = new SchemaBuilder<{
  Context: GraphQLContext;
  DefaultFieldNullability: false;
  DefaultInputFieldRequiredness: false;
  Scalars: {
    DateTime: { Input: Date; Output: Date | string };
    JSON: { Input: JsonValue; Output: unknown };
    URL: { Input: string; Output: string };
  };
}>({ defaultFieldNullability: false });

builder.addScalarType("DateTime", DateTimeScalar);
builder.addScalarType("JSON", JSONScalar);
builder.addScalarType("URL", URLScalar);
