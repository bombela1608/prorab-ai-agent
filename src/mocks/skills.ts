import type { GraphQLFieldResolver } from "graphql";
import { SKILL_NAME_MAX } from "@/modules/schedule/rules";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { newId } from "@/platform/ids";
import type { MockRecord, Store } from "./store";

// The mock of skills (PILOT-B6.1, #444) for the skills at the employee and the service of PILOT-F8.2 (#453), with the
// rules of src/modules/schedule/skills.ts and of `requirements` in src/modules/catalog/commands.ts.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

const ref = (type: string, id: string) => ({ __ref: type, id });
const nowIso = () => new Date().toISOString();
const error = (code: string, reason: string | null, message: string, field: string[] | null = null) => ({ __typename: "UserError", code, reason, message, field, details: null });

const skill = (name: string): MockRecord => ({ __typename: "Skill", id: newId(), createdAt: nowIso(), updatedAt: nowIso(), version: 1, name });

/**
 * The skills of alpha and who has them: Dina, Lee, Alex Adams, Blair Adams and Blair Baker are plumbers, Dina also
 * fits gas, Ivan is the electrician. AC repair needs an electrician and a second person who lifts, so its visits need
 * two people.
 */
export function alphaSkills(input: { employees: MockRecord[]; services: MockRecord[] }): MockRecord[] {
  const skills = Object.fromEntries(["Plumbing", "Gas fitting", "Electrical", "Heavy lifting"].map((name) => [name, skill(name)]));
  // Alex Adams, Blair Adams and Blair Baker clean the drains that the calendar tests move between them, which the mock
  // refuses without the skill (PILOT-F8.5). Casey Diaz cleans one without it, which the calendar marks.
  const has: Record<string, string[]> = {
    "Dina Roy": ["Plumbing", "Gas fitting"],
    "Lee Chan": ["Plumbing", "Heavy lifting"],
    "Ivan Petrov": ["Electrical"],
    "Alex Adams": ["Plumbing"],
    "Blair Adams": ["Plumbing"],
    "Blair Baker": ["Plumbing"],
  };
  for (const employee of input.employees) employee.skills = (has[String(employee.fullName)] ?? []).sort().map((name) => ref("Skill", skills[name].id));
  const needs: Record<string, [string, number][]> = { "AC repair": [["Electrical", 1], ["Heavy lifting", 1]], "Drain cleaning": [["Plumbing", 1]] };
  for (const service of input.services) service.requirements = (needs[String(service.name)] ?? []).map(([name, quantity]) => requirement(skills[name].id, quantity));
  return Object.values(skills);
}

const requirement = (skillId: string, quantity: number) => ({ __typename: "ServiceRequirement", skill: ref("Skill", skillId), resourceKind: null, quantity });

/**
 * The problems of the skills a service needs, as requirementProblems of the server: each names a skill that exists, once,
 * for at least one person. Returns the stored requirements, or the errors.
 */
export function requirementsOf(store: Store, requirements: unknown): { requirements: ReturnType<typeof requirement>[] | null; errors: ReturnType<typeof error>[] } {
  if (!Array.isArray(requirements)) return { requirements: null, errors: [] };
  const errors: ReturnType<typeof error>[] = [];
  const seen = new Set<string>();
  (requirements as { skillId?: string | null; resourceKind?: string | null; quantity: number }[]).forEach((entry, index) => {
    const field = ["input", "requirements", String(index)];
    if (entry.resourceKind != null) errors.push(error("VALIDATION", "invalid", "Only skills can be needed for now.", [...field, "resourceKind"]));
    else if (!entry.skillId) errors.push(error("VALIDATION", "required", "Choose the skill.", [...field, "skillId"]));
    else if (seen.has(entry.skillId)) errors.push(error("VALIDATION", "taken", "This skill is needed once already.", [...field, "skillId"]));
    else if (!store.get("Skill", entry.skillId)) errors.push(error("VALIDATION", "invalid", "The skill does not exist.", [...field, "skillId"]));
    if (entry.skillId) seen.add(entry.skillId);
    if (entry.quantity < 1) errors.push(error("VALIDATION", "not_positive", "At least one person is needed.", [...field, "quantity"]));
  });
  if (errors.length > 0) return { requirements: null, errors };
  return { requirements: (requirements as { skillId: string; quantity: number }[]).map((entry) => requirement(entry.skillId, entry.quantity)), errors: [] };
}

export function skillResolvers(deps: { storeOf: (tenantId: string) => Store }) {
  const byName = (a: MockRecord, b: MockRecord) => String(a.name).localeCompare(String(b.name)) || a.id.localeCompare(b.id);

  const Query: Record<string, Resolver> = {
    skills: (_parent, _args, context) => deps.storeOf(allowed(context, "catalog.read").tenantId).all("Skill").sort(byName),
  };

  const Mutation: Record<string, Resolver> = {
    // Names are unique in a company, without regard to case.
    skillSave: (_parent, args, context) => {
      const store = deps.storeOf(allowed(context, "catalog.manage").tenantId);
      const name = String(args.name ?? "").trim();
      if (!name) return { skill: null, errors: [error("VALIDATION", "required", "Enter the name.", ["name"])] };
      if (name.length > SKILL_NAME_MAX) return { skill: null, errors: [error("VALIDATION", "too_long", "The name is too long.", ["name"])] };
      const current = typeof args.id === "string" ? store.get("Skill", args.id) : null;
      if (typeof args.id === "string" && !current) return { skill: null, errors: [error("NOT_FOUND", null, "No skill has this id.", ["id"])] };
      if (current && typeof args.version === "number" && args.version !== current.version) {
        return { skill: current, errors: [error("CONFLICT", "version_old", "The skill was changed in the meantime.")] };
      }
      if (store.all("Skill").some((other) => other.id !== current?.id && String(other.name).toLowerCase() === name.toLowerCase())) {
        return { skill: current, errors: [error("VALIDATION", "taken", "Another skill has this name.", ["name"])] };
      }
      if (current) return { skill: Object.assign(current, { name, updatedAt: nowIso(), version: Number(current.version) + 1 }), errors: [] };
      return { skill: store.put(skill(name)), errors: [] };
    },
    // The list replaces the skills the employee had.
    employeeSkillsSet: (_parent, args, context) => {
      const store = deps.storeOf(allowed(context, "employee.manage").tenantId);
      const employee = store.get("Employee", String(args.employeeId));
      if (!employee) return { employee: null, errors: [error("NOT_FOUND", null, "No employee has this id.", ["employeeId"])] };
      const wanted = [...new Set(args.skillIds as string[])];
      if (wanted.some((id) => !store.get("Skill", id))) return { employee, errors: [error("VALIDATION", "invalid", "A skill does not exist.", ["skillIds"])] };
      employee.skills = wanted
        .map((id) => store.get("Skill", id)!)
        .sort(byName)
        .map((entry) => ref("Skill", entry.id));
      return { employee, errors: [] };
    },
  };

  return { Query, Mutation };
}
