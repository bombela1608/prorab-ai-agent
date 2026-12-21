import SchemaBuilder from "@pothos/core";
import type { GraphQLContext } from "../context";
import type { JsonValue } from "../scalars";
import { BigIntScalar, DateScalar, DateTimeScalar, DecimalScalar, JSONScalar, URLScalar } from "../scalars";

/** Builder of the portal schema: docs/api/graphql/portal.graphql, the pages of one company for its customers. */
export const builder = new SchemaBuilder<{
  Context: GraphQLContext;
  DefaultFieldNullability: false;
  DefaultInputFieldRequiredness: false;
  Scalars: {
    DateTime: { Input: Date; Output: Date | string };
    Date: { Input: string; Output: string };
    Decimal: { Input: string; Output: string };
    BigInt: { Input: bigint; Output: bigint | number | string };
    JSON: { Input: JsonValue; Output: unknown };
    URL: { Input: string; Output: string };
  };
}>({ defaultFieldNullability: false });

builder.addScalarType("DateTime", DateTimeScalar);
builder.addScalarType("Date", DateScalar);
builder.addScalarType("Decimal", DecimalScalar);
builder.addScalarType("BigInt", BigIntScalar);
builder.addScalarType("JSON", JSONScalar);
builder.addScalarType("URL", URLScalar);
