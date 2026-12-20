import {
  execute,
  getNamedType,
  isEnumType,
  isInputObjectType,
  isListType,
  isLeafType,
  isNonNullType,
  parse,
  type GraphQLField,
  type GraphQLInputType,
  type GraphQLObjectType,
} from "graphql";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { RequestContext } from "@/platform/context";
import { createDatabase } from "@/platform/db";
import { isAppError } from "@/platform/errors";
import { staffSchema } from "@/platform/graphql/staff/schema";
import { newId } from "@/platform/ids";
import { addMember, contextOf, createLogin, createStaffCompany } from "../../../test/staff";
import { ROLE_NAMES, roleKey, systemRoles, type RoleName } from "./index";

// MVP-B4, done when 1: every built operation of the staff schema, called with each role, is refused exactly when
// docs/api/permissions.md does not give the role its permission. The operations come from the schema, so each later
// story only builds its own and this test checks it too.

const owner = createDatabase(inject("ownerDatabaseUrl"));
/**
 * Every built operation as every role, one after another: some thousand requests. Alone they take 3 seconds; while the
 * whole suite runs, the database answers each one later, and the test took over 30.
 */
const ALL_OPERATIONS_TEST_MS = 120_000;
const contexts = new Map<RoleName, RequestContext>();

beforeAll(async () => {
  const founder = await createLogin(owner, "Olivia Owner");
  const company = await createStaffCompany(owner, founder);
  contexts.set("Owner", await contextOf(company.id, founder));
  for (const name of ROLE_NAMES.filter((role) => role !== "Owner")) {
    const login = await createLogin(owner, `${name} Person`);
    await addMember(owner, company.id, login, roleKey(name));
    contexts.set(name, await contextOf(company.id, login));
  }
});

afterAll(() => owner.$disconnect());

/** A value of an input type with only its required fields. */
function sample(type: GraphQLInputType): unknown {
  if (isNonNullType(type)) return sample(type.ofType);
  if (isListType(type)) return [sample(type.ofType)];
  if (isEnumType(type)) return type.getValues()[0].value;
  if (isInputObjectType(type)) {
    return Object.fromEntries(
      Object.values(type.getFields())
        .filter((field) => isNonNullType(field.type))
        .map((field) => [field.name, sample(field.type)]),
    );
  }
  const values: Record<string, unknown> = { ID: newId(), Int: 1, Boolean: true, DateTime: "2027-01-01T00:00:00Z", Date: "2027-01-01", JSON: {}, BigInt: "1", Decimal: "1", URL: "https://example.com" };
  return type.name in values ? values[type.name] : "x";
}

function operation(kind: "query" | "mutation", field: GraphQLField<unknown, unknown>) {
  const required = field.args.filter((arg) => isNonNullType(arg.type));
  const definitions = required.map((arg) => `$${arg.name}: ${arg.type.toString()}`).join(", ");
  const passed = required.map((arg) => `${arg.name}: $${arg.name}`).join(", ");
  const select = isLeafType(getNamedType(field.type)) ? "" : "{ __typename }";
  return {
    text: `${kind}${definitions ? `(${definitions})` : ""} { ${field.name}${passed ? `(${passed})` : ""} ${select} }`,
    variables: Object.fromEntries(required.map((arg) => [arg.name, sample(arg.type)])),
  };
}

const permissionOf = (field: GraphQLField<unknown, unknown>) => (field.extensions?.directives as { auth?: { permission?: string } } | undefined)?.auth?.permission;

/** The operations with a permission, by kind. */
function operations(): { kind: "query" | "mutation"; field: GraphQLField<unknown, unknown>; permission: string }[] {
  const roots: ["query" | "mutation", GraphQLObjectType | null | undefined][] = [
    ["query", staffSchema.getQueryType()],
    ["mutation", staffSchema.getMutationType()],
  ];
  return roots.flatMap(([kind, root]) =>
    Object.values(root?.getFields() ?? {})
      .map((field) => ({ kind, field, permission: permissionOf(field) }))
      .filter((entry): entry is { kind: "query" | "mutation"; field: GraphQLField<unknown, unknown>; permission: string } => entry.permission !== undefined),
  );
}

/** The top-level code of an answer, or null if the operation ran. */
async function codeOf(kind: "query" | "mutation", field: GraphQLField<unknown, unknown>, context: RequestContext): Promise<string | null> {
  const { text, variables } = operation(kind, field);
  const result = await execute({
    schema: staffSchema,
    document: parse(text),
    variableValues: variables,
    contextValue: { requestId: context.requestId, request: new Request("http://test/"), session: { ...context, now: new Date() }, companyId: context.tenantId, idempotencyKey: newId() },
  });
  const error = result.errors?.[0];
  if (!error) return null;
  const original = error.originalError;
  return isAppError(original) ? original.code : `unexpected: ${error.message}`;
}

describe("each built operation with each role", () => {
  it("is refused with FORBIDDEN exactly when the permissions table does not give the role its permission", { timeout: ALL_OPERATIONS_TEST_MS }, async () => {
    const table = systemRoles();
    const built: string[] = [];
    const differences: string[] = [];
    for (const { kind, field, permission } of operations()) {
      const answers = new Map<RoleName, string | null>();
      for (const role of ROLE_NAMES) answers.set(role, await codeOf(kind, field, contexts.get(role)!));
      if ([...answers.values()].every((code) => code === "NOT_IMPLEMENTED")) continue;
      built.push(field.name);
      for (const role of ROLE_NAMES) {
        const granted = table[role].some((entry) => entry.permission === permission);
        const code = answers.get(role) ?? null;
        if (code?.startsWith("unexpected")) differences.push(`${field.name} as ${role}: ${code}`);
        else if (granted === (code === "FORBIDDEN")) differences.push(`${field.name} as ${role}: ${granted ? "refused" : "allowed"}, but ${permission} is ${granted ? "" : "not "}granted`);
      }
    }
    expect(differences).toEqual([]);
    // The operations of MVP-B2 to B4 are built: the test sees them all.
    expect(built).toEqual(
      expect.arrayContaining(["tenant", "settings", "locations", "history", "me", "members", "roles", "employees", "tenantSettingSet", "locationSave", "locationArchive"]),
    );
    expect(built).toEqual(
      expect.arrayContaining(["memberInvite", "memberReinvite", "memberInvitationRevoke", "memberRoleSet", "memberSuspend", "memberRestore", "memberRemove", "employeeSave"]),
    );
  });
});
