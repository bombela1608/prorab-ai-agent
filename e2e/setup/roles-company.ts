// Prepares the company of e2e/roles.spec.ts with the code of the app, which Playwright cannot load (the generated
// Prisma client is an ES module): a company with one member of each role, and for each role the pages of the menu it
// may open and the stored operations it may not use, with variables that pass validation. Prints them as JSON.
// Run with `tsx e2e/setup/roles-company.ts`; it uses the database of .env.local.
import { readFileSync } from "node:fs";
import {
  getNamedType,
  isEnumType,
  isInputObjectType,
  isListType,
  isNonNullType,
  isScalarType,
  Kind,
  parse,
  typeFromAST,
  visit,
  type GraphQLInputType,
  type OperationDefinitionNode,
} from "graphql";

process.loadEnvFile(".env.local");

const ROLES = { Owner: "owner", Admin: "admin", Operations: "operations", Finance: "finance", HR: "hr", Specialist: "specialist" } as const;
type Role = keyof typeof ROLES;

/** docs/api/permissions.md: the roles of each permission, and the permission of each operation. */
function permissionsTable() {
  const rolesOf = new Map<string, Set<Role>>();
  const permissionOf = new Map<string, string>();
  for (const line of readFileSync("docs/api/permissions.md", "utf8").split("\n")) {
    const match = /^\| `([a-z.]+)` \| ([^|]+) \| ([^|]+) \|$/.exec(line);
    if (!match) continue;
    const names = match[2].trim() === "All" ? (Object.keys(ROLES) as Role[]) : (match[2].split(",").map((entry) => entry.replace("(own)", "").trim()) as Role[]);
    rolesOf.set(match[1], new Set(names));
    for (const operation of match[3].matchAll(/`([A-Za-z]+)`/g)) permissionOf.set(operation[1], match[1]);
  }
  return { rolesOf, permissionOf };
}

async function main() {
  const { createDatabase } = await import("@/platform/db");
  const { staffSchema } = await import("@/platform/graphql/staff/schema");
  const { staffMenu } = await import("@/ui/menu");
  const { addMember, createLogin, createStaffCompany } = await import("../../test/staff");

  const { rolesOf, permissionOf } = permissionsTable();
  const may = (role: Role, permission: string) => rolesOf.get(permission)?.has(role) ?? false;

  /** A value of a type that passes validation, so the request reaches the check of the permission. */
  const sample = (type: GraphQLInputType): unknown => {
    if (isNonNullType(type)) return sample(type.ofType);
    if (isListType(type)) return [];
    const named = getNamedType(type);
    if (isEnumType(named)) return named.getValues()[0].value;
    if (isInputObjectType(named))
      return Object.fromEntries(Object.values(named.getFields()).flatMap((field) => (isNonNullType(field.type) ? [[field.name, sample(field.type)]] : [])));
    if (isScalarType(named)) {
      const values: Record<string, unknown> = {
        ID: "01960000-0000-7000-8000-000000000001",
        String: "x",
        Int: 1,
        Float: 1,
        Boolean: false,
        DateTime: new Date().toISOString(),
        Date: "2026-12-17",
        BigInt: "1",
        Decimal: "1",
        URL: "https://example.com",
        JSON: {},
      };
      return values[named.name] ?? "x";
    }
    return null;
  };

  // The stored operations of our pages: the only ones production accepts.
  const stored = Object.entries((JSON.parse(readFileSync("src/generated/graphql/operations.json", "utf8")) as { staff: Record<string, string> }).staff).map(([hash, text]) => {
    const operation = parse(text).definitions.find((definition) => definition.kind === Kind.OPERATION_DEFINITION) as OperationDefinitionNode;
    const fields = operation.selectionSet.selections.flatMap((selection) => (selection.kind === Kind.FIELD ? [selection.name.value] : []));
    // A field behind @include or @skip is selected, so the check of its permission runs (issue #270).
    const selecting = new Map<string, boolean>();
    visit(operation, {
      Directive(directive) {
        const condition = directive.arguments?.find((argument) => argument.name.value === "if")?.value;
        if (condition?.kind !== Kind.VARIABLE) return;
        if (directive.name.value === "include") selecting.set(condition.name.value, true);
        if (directive.name.value === "skip") selecting.set(condition.name.value, false);
      },
    });
    const variables = Object.fromEntries(
      (operation.variableDefinitions ?? []).flatMap((definition) => {
        const name = definition.variable.name.value;
        if (selecting.has(name)) return [[name, selecting.get(name)]];
        return definition.type.kind === Kind.NON_NULL_TYPE ? [[name, sample(typeFromAST(staffSchema, definition.type) as GraphQLInputType)]] : [];
      }),
    );
    return { hash, name: operation.name?.value ?? "", fields, variables };
  });

  const owner = createDatabase(process.env.MIGRATION_DATABASE_URL!);
  const founder = await createLogin(owner, "Rita Roles");
  const company = await createStaffCompany(owner, founder);
  const roles: Record<string, { cookie: string; pages: { href: string; allowed: boolean }[]; forbidden: typeof stored }> = {};
  const all = staffMenu(company.slug, () => true).flatMap((group) => group.children ?? [group]);
  for (const role of Object.keys(ROLES) as Role[]) {
    const login = role === "Owner" ? founder : await createLogin(owner, `${role} Person`);
    if (role !== "Owner") await addMember(owner, company.id, login, ROLES[role]);
    const allowed = new Set(staffMenu(company.slug, (permission) => may(role, permission)).flatMap((group) => (group.children ?? [group]).map((entry) => entry.href)));
    roles[role] = {
      cookie: login.cookie,
      pages: all.map((entry) => ({ href: entry.href, allowed: allowed.has(entry.href) })),
      forbidden: stored.filter((entry) => entry.fields.some((field) => permissionOf.has(field) && !may(role, permissionOf.get(field)!))),
    };
  }
  // A second company for the separation of companies (done when 3), and a customer in each, with names to look for.
  const { newId } = await import("@/platform/ids");
  const otherFounder = await createLogin(owner, "Otto Other");
  const other = await createStaffCompany(owner, otherFounder);
  const stamp = Date.now().toString(36);
  const customers = { own: `Alma Own ${stamp}`, other: `Bea Other ${stamp}` };
  await owner.customer.create({ data: { id: newId(), tenantId: company.id, displayName: customers.own } });
  await owner.customer.create({ data: { id: newId(), tenantId: other.id, displayName: customers.other } });
  await owner.$disconnect();
  process.stdout.write(JSON.stringify({ slug: company.slug, roles, other: { slug: other.slug, cookie: otherFounder.cookie }, customers }));
  process.exit(0);
}

void main();
