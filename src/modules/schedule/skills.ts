import { z } from "zod";
import { employeesInRange } from "@/modules/team";
import { defineCommand, ok, refused, refusedWith } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import type { UserError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { SKILL_NAME_MAX } from "./rules";

// Skills of PILOT-B6: who can do what. A service needs skills (catalogItemSave, `requirements`), and the employees of a
// visit together must have them; free times read them in PILOT-B6.2.

const id = z.uuid();
const version = z.number().int().nullish();

const invalid = (field: string[], message: string, reason = "invalid"): UserError => ({ code: "VALIDATION", reason, message, field });
const TAKEN = invalid(["name"], "Another skill has this name.", "taken");
const isUniqueViolation = (error: unknown) => (error as { code?: string } | null)?.code === "P2002";

/** Creates or renames a skill. Names are unique in a company, without regard to case. */
export const saveSkill = defineCommand({
  name: "skill.save",
  permission: "catalog.manage",
  input: z.object({ id: id.nullish(), name: z.string(), version }),
  async run({ tx, tenantId, now }, input) {
    const name = input.name.trim();
    if (!name) return refused(invalid(["name"], "Enter the name.", "required"));
    if (name.length > SKILL_NAME_MAX) return refused(invalid(["name"], "The name is too long.", "too_long"));
    const current = input.id ? await tx.skill.findUnique({ where: { id: input.id } }) : null;
    if (input.id && !current) return refused({ code: "NOT_FOUND", message: "No skill has this id.", field: ["id"] });
    if (current && input.version != null && input.version !== current.version) {
      return refusedWith({ id: current.id }, { code: "CONFLICT", reason: "version_old", message: "The skill was changed in the meantime." });
    }
    const taken = () => (current ? refusedWith({ id: current.id }, TAKEN) : refused(TAKEN));
    const other = await tx.skill.count({ where: { name: { equals: name, mode: "insensitive" }, ...(current ? { id: { not: current.id } } : {}) } });
    if (other > 0) return taken();
    try {
      if (!current) {
        const created = await tx.skill.create({ data: { id: newId(), tenantId, name, createdAt: now, updatedAt: now } });
        return ok({ id: created.id });
      }
      await tx.skill.update({ where: { id: current.id }, data: { name, updatedAt: now, version: { increment: 1 } } });
      return ok({ id: current.id });
    } catch (error) {
      // Two saves of "Gas" and "gas" at once both pass the count; the index on (tenant_id, lower(name)) lets one in.
      if (isUniqueViolation(error)) return taken();
      throw error;
    }
  },
});

/**
 * Sets the skills of an employee: the list replaces the ones before. The employee is locked, so two changes at once
 * end with one of the two lists, never a mix.
 */
export const setEmployeeSkills = defineCommand({
  name: "employee.skills.set",
  permission: "employee.manage",
  input: z.object({ employeeId: id, skillIds: z.array(id) }),
  async run(scope, input) {
    const { tx, tenantId, now } = scope;
    const employee = await tx.employee.findFirst({ where: { AND: [{ id: input.employeeId }, employeesInRange(scopeFilter(scope, "employee.manage"))] } });
    if (!employee) return refused({ code: "NOT_FOUND", message: "No employee has this id.", field: ["employeeId"] });
    const wanted = [...new Set(input.skillIds)];
    const known = await tx.skill.findMany({ where: { id: { in: wanted } }, select: { id: true } });
    if (known.length !== wanted.length) return refusedWith({ id: employee.id }, invalid(["skillIds"], "A skill does not exist."));
    await tx.$queryRaw`select id from employee where id = ${employee.id}::uuid for update`;
    await tx.employeeSkill.deleteMany({ where: { employeeId: employee.id, skillId: { notIn: wanted } } });
    const had = new Set((await tx.employeeSkill.findMany({ where: { employeeId: employee.id }, select: { skillId: true } })).map((row) => row.skillId));
    const added = wanted.filter((skillId) => !had.has(skillId));
    if (added.length > 0) {
      await tx.employeeSkill.createMany({ data: added.map((skillId) => ({ id: newId(), tenantId, employeeId: employee.id, skillId, createdAt: now, updatedAt: now })) });
    }
    return ok({ id: employee.id });
  },
});

/** `skills`: all skills of the company, by name. */
export async function readSkills(context: RequestContext) {
  scopeFilter(context, "catalog.read");
  return withTenant(context.tenantId, (tx) => tx.skill.findMany({ orderBy: [{ name: "asc" }, { id: "asc" }] }));
}

export async function readSkill(context: RequestContext, skillId: string) {
  return withTenant(context.tenantId, (tx) => tx.skill.findUnique({ where: { id: skillId } }));
}

/** The skills of employees, by employee, each list by name. One read for all of them. */
export async function skillsOfEmployees(tenantId: string, employeeIds: readonly string[]) {
  const rows = await withTenant(tenantId, (tx) =>
    tx.employeeSkill.findMany({ where: { employeeId: { in: [...employeeIds] } }, include: { skill: true }, orderBy: [{ skill: { name: "asc" } }, { skillId: "asc" }] }),
  );
  const skills = new Map<string, (typeof rows)[number]["skill"][]>();
  for (const row of rows) skills.set(row.employeeId, [...(skills.get(row.employeeId) ?? []), row.skill]);
  return skills;
}
