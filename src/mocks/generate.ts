import {
  getNamedType,
  isEnumType,
  isInterfaceType,
  isListType,
  isNonNullType,
  isObjectType,
  isScalarType,
  isUnionType,
  type GraphQLNamedType,
  type GraphQLObjectType,
  type GraphQLOutputType,
  type GraphQLSchema,
} from "graphql";
import { MOCK_NOW } from "./fixtures";

// Example values for every type of the schema, so that each page of the MVP opens without a database.
// They are fixed: the same schema always gives the same records. Totals, taxes, balances and free times are such fixed
// values and do not follow a change, as MVP-I1 decides.

/** A link to another record of the store. The mock resolves it when the field is read. */
export interface Ref {
  __ref: string;
  id: string;
}

export const isRef = (value: unknown): value is Ref => typeof value === "object" && value !== null && "__ref" in value;

/** Deterministic id of the n-th record of a type, such as 01960000-0000-7000-8000-001a00000003. */
export function mockId(typeIndex: number, index: number): string {
  return `01960000-0000-7000-8000-${typeIndex.toString(16).padStart(4, "0")}${(index + 1).toString(16).padStart(8, "0")}`;
}

const PEOPLE = ["Maria Perez", "John Carter", "Aisha Khan", "Tom Nguyen", "Lena Fischer", "Carlos Ruiz", "Mia Wong", "Omar Haddad", "Sofia Rossi", "Ben Clark"];

/** Fields that are empty in the examples, because a value would mean the record is archived, cancelled or the like. */
const EMPTY_WHEN_NULLABLE = /^(archived|deleted|cancelled|canceled|voided|left|closed|expired|lost|disqualified|duplicate|hold|replaced|ended|failed|returned|refunded|written)/i;

export function isNodeType(type: GraphQLNamedType): type is GraphQLObjectType {
  return isObjectType(type) && type.getInterfaces().some((face) => face.name === "Node");
}

export class Generator {
  private readonly nodeTypes: GraphQLObjectType[];

  constructor(
    private readonly schema: GraphQLSchema,
    /** How many records each node type has, so that links point to records that exist. */
    private readonly countOf: (typeName: string) => number,
    /** The id of the n-th record of a type, for types whose records are written by hand. */
    private readonly idOf: (typeName: string, index: number) => string | null = () => null,
  ) {
    this.nodeTypes = Object.values(schema.getTypeMap())
      .filter(isNodeType)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  typeIndex(typeName: string): number {
    return this.nodeTypes.findIndex((type) => type.name === typeName) + 1;
  }

  get nodes(): GraphQLObjectType[] {
    return this.nodeTypes;
  }

  ref(typeName: string, index: number): Ref | null {
    const count = this.countOf(typeName);
    if (count === 0) return null;
    return { __ref: typeName, id: this.idOf(typeName, index % count) ?? mockId(this.typeIndex(typeName), index % count) };
  }

  /** A whole object of a type. `index` makes records differ; `depth` stops endless nesting. */
  object(type: GraphQLObjectType, index: number, depth = 0, fixed: Record<string, unknown> = {}): Record<string, unknown> {
    const value: Record<string, unknown> = { __typename: type.name };
    for (const field of Object.values(type.getFields())) {
      if (field.name in fixed) {
        value[field.name] = fixed[field.name];
        continue;
      }
      // Fields with arguments, such as nested connections, are computed when read.
      if (field.args.length > 0) continue;
      value[field.name] = this.value(field.type, field.name, type.name, index, depth);
    }
    return value;
  }

  value(type: GraphQLOutputType, field: string, owner: string, index: number, depth: number): unknown {
    if (isNonNullType(type)) return this.value(type.ofType, field, owner, index, depth) ?? this.required(type.ofType, field, owner, index);
    if (EMPTY_WHEN_NULLABLE.test(field) || depth > 3) return null;
    if (isListType(type)) {
      const item = getNamedType(type);
      if (isNodeType(item)) return [0, 1].map((n) => this.ref(item.name, index + n)).filter((ref) => ref !== null);
      if (depth > 2) return [];
      return [this.value(type.ofType, field, owner, index, depth + 1)].filter((entry) => entry !== null);
    }
    const named = getNamedType(type);
    if (isNodeType(named)) return this.ref(named.name, index);
    if (isObjectType(named)) return this.object(named, index, depth + 1);
    if (isInterfaceType(named) || isUnionType(named)) {
      const possible = this.schema.getPossibleTypes(named).find((candidate) => isNodeType(candidate) && this.countOf(candidate.name) > 0);
      return possible ? this.ref(possible.name, index) : null;
    }
    if (isEnumType(named)) {
      const values = named.getValues();
      return values[index % values.length].name;
    }
    if (isScalarType(named)) return this.scalar(named.name, field, owner, index);
    return null;
  }

  // A non-null value where the generator would give null, such as a link to a type without records.
  private required(type: GraphQLOutputType, field: string, owner: string, index: number): unknown {
    const named = getNamedType(type);
    if (isListType(type)) return [];
    if (isObjectType(named)) return this.object(named, index, 4);
    if (isEnumType(named)) return named.getValues()[0].name;
    if (isScalarType(named)) return this.scalar(named.name, field, owner, index);
    return null;
  }

  scalar(scalar: string, field: string, owner: string, index: number): unknown {
    const n = index + 1;
    switch (scalar) {
      case "ID":
        return mockId(0, index);
      case "Int":
        return field === "version" ? 1 : /minutes/i.test(field) ? 60 : n;
      case "Float":
        return n;
      case "Boolean":
        return /^(is|has|can)/.test(field) ? index === 0 : false;
      case "BigInt":
        return String(10_000 * n);
      case "Decimal":
        return field.toLowerCase().includes("rate") || field.toLowerCase().includes("percent") ? "8.25" : `${n}.00`;
      case "DateTime":
        return new Date(Date.parse(MOCK_NOW) + (index - 2) * 86_400_000).toISOString();
      case "Date":
        return new Date(Date.parse(MOCK_NOW) + (index - 2) * 86_400_000).toISOString().slice(0, 10);
      case "JSON":
        return {};
      case "URL":
        return `https://files.example/${owner.toLowerCase()}/${n}`;
      default:
        return this.text(field, owner, index);
    }
  }

  private text(field: string, owner: string, index: number): string {
    const n = index + 1;
    const lower = field.toLowerCase();
    if (lower.includes("email")) return `person${n}@example.com`;
    if (lower.includes("phone")) return `+1206555${String(100 + n).padStart(4, "0")}`;
    if (lower === "currency") return "USD";
    if (lower === "country") return "US";
    if (lower === "timezone") return "America/Los_Angeles";
    if (lower === "locale") return "en-US";
    if (lower === "number") return `${owner.slice(0, 2).toUpperCase()}-${500 + n}`;
    if (lower === "slug") return `item-${n}`;
    if (lower === "key") return `${owner.toLowerCase()}_${n}`;
    if (lower.includes("contactname") || lower === "fullname" || (lower === "displayname" && owner === "Customer")) return PEOPLE[index % PEOPLE.length];
    if (lower === "name" || lower === "displayname" || lower === "title") return `${owner.replace(/([a-z])([A-Z])/g, "$1 $2")} ${n}`;
    if (lower === "line1") return `${100 + n} Pine St`;
    if (lower === "city") return "Seattle";
    if (lower === "region") return "WA";
    if (lower === "postalcode") return "98101";
    return `${field} ${n}`;
  }
}
