import { GraphQLScalarType, Kind, type ValueNode } from "graphql";

// The scalars of docs/api/graphql. They have no description there, so they have none here.

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL = /^-?\d+(\.\d+)?$/;
const INTEGER = /^-?\d+$/;
/**
 * A moment in ISO 8601 with its zone, `Z` or an offset, such as 2026-12-19T15:00:00Z or 2026-12-19T09:00-06:00. A time
 * without a zone would be read in the zone of the server, so it is refused (#142).
 */
const ISO_MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/i;

function fail(name: string, value: unknown): never {
  throw new TypeError(`${name} cannot represent ${JSON.stringify(value)}.`);
}

/** A value that JSON can hold. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** False for a day such as 2025-02-30, which Date would move on to March 2. */
function dayExists(day: string): boolean {
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

function parseDateTime(value: unknown): Date {
  const date = typeof value === "string" && ISO_MOMENT.test(value) && dayExists(value.slice(0, 10)) ? new Date(value) : new Date(NaN);
  if (Number.isNaN(date.getTime())) fail("DateTime", value);
  return date;
}

export const DateTimeScalar = new GraphQLScalarType<Date, string>({
  name: "DateTime",
  serialize(value) {
    const date = value instanceof Date ? value : new Date(String(value));
    if (Number.isNaN(date.getTime())) fail("DateTime", value);
    return date.toISOString();
  },
  parseValue: parseDateTime,
  parseLiteral: (ast) => (ast.kind === Kind.STRING ? parseDateTime(ast.value) : fail("DateTime", ast.kind)),
});

export const DateScalar = new GraphQLScalarType<string, string>({
  name: "Date",
  serialize: (value) => (typeof value === "string" && ISO_DATE.test(value) ? value : fail("Date", value)),
  parseValue: (value) => (typeof value === "string" && ISO_DATE.test(value) ? value : fail("Date", value)),
  parseLiteral: (ast) => (ast.kind === Kind.STRING && ISO_DATE.test(ast.value) ? ast.value : fail("Date", ast.kind)),
});

/** A decimal number as text, so no precision is lost. */
export const DecimalScalar = new GraphQLScalarType<string, string>({
  name: "Decimal",
  serialize: (value) => (DECIMAL.test(String(value)) ? String(value) : fail("Decimal", value)),
  parseValue: (value) => (typeof value === "string" && DECIMAL.test(value) ? value : fail("Decimal", value)),
  parseLiteral: (ast) =>
    (ast.kind === Kind.STRING || ast.kind === Kind.FLOAT || ast.kind === Kind.INT) && DECIMAL.test(ast.value)
      ? ast.value
      : fail("Decimal", ast.kind),
});

/**
 * Whole numbers beyond 2^53, such as money in cents. Sent as text: a JSON number is refused, because JSON has already
 * rounded it above 2^53 (#142). In the query itself an integer literal is exact and allowed.
 */
export const BigIntScalar = new GraphQLScalarType<bigint, string>({
  name: "BigInt",
  serialize: (value) => (INTEGER.test(String(value)) ? String(value) : fail("BigInt", value)),
  parseValue: (value) => (typeof value === "string" && INTEGER.test(value) ? BigInt(value) : fail("BigInt", value)),
  parseLiteral: (ast) =>
    (ast.kind === Kind.STRING || ast.kind === Kind.INT) && INTEGER.test(ast.value) ? BigInt(ast.value) : fail("BigInt", ast.kind),
});

function jsonLiteral(ast: ValueNode): JsonValue {
  switch (ast.kind) {
    case Kind.STRING:
    case Kind.BOOLEAN:
      return ast.value;
    case Kind.INT:
    case Kind.FLOAT:
      return Number(ast.value);
    case Kind.NULL:
      return null;
    case Kind.LIST:
      return ast.values.map(jsonLiteral);
    case Kind.OBJECT:
      return Object.fromEntries(ast.fields.map((f) => [f.name.value, jsonLiteral(f.value)]));
    default:
      return fail("JSON", ast.kind);
  }
}

export const JSONScalar = new GraphQLScalarType<JsonValue, unknown>({
  name: "JSON",
  serialize: (value) => value,
  parseValue: (value) => value as JsonValue,
  parseLiteral: jsonLiteral,
});

function checkUrl(value: unknown): string {
  if (typeof value !== "string" || !URL.canParse(value)) fail("URL", value);
  return value;
}

export const URLScalar = new GraphQLScalarType<string, string>({
  name: "URL",
  serialize: checkUrl,
  parseValue: checkUrl,
  parseLiteral: (ast) => (ast.kind === Kind.STRING ? checkUrl(ast.value) : fail("URL", ast.kind)),
});
