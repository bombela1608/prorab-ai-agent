import { GraphQLScalarType, Kind, type ValueNode } from "graphql";

// The scalars of docs/api/graphql. They have no description there, so they have none here.

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL = /^-?\d+(\.\d+)?$/;
const INTEGER = /^-?\d+$/;

function fail(name: string, value: unknown): never {
  throw new TypeError(`${name} cannot represent ${JSON.stringify(value)}.`);
}

/** A value that JSON can hold. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

function parseDateTime(value: unknown): Date {
  const date = typeof value === "string" ? new Date(value) : new Date(NaN);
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

/** Is it a day of the calendar? A Date would roll 2025-02-31 into March, so the day must come back as it went in. */
function isCalendarDay(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

export const DateScalar = new GraphQLScalarType<string, string>({
  name: "Date",
  serialize: (value) => (isCalendarDay(value) ? value : fail("Date", value)),
  parseValue: (value) => (isCalendarDay(value) ? value : fail("Date", value)),
  parseLiteral: (ast) => (ast.kind === Kind.STRING && isCalendarDay(ast.value) ? ast.value : fail("Date", ast.kind)),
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

/** Whole numbers beyond 2^53, such as money in cents. Sent as text. */
export const BigIntScalar = new GraphQLScalarType<bigint, string>({
  name: "BigInt",
  serialize: (value) => (INTEGER.test(String(value)) ? String(value) : fail("BigInt", value)),
  parseValue: (value) =>
    (typeof value === "string" || typeof value === "number") && INTEGER.test(String(value))
      ? BigInt(value)
      : fail("BigInt", value),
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
