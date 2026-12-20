import { afterAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { withTenant } from "@/platform/tenancy";
import { countQueries } from "../../../test/count-queries";
import { contextOf, createLogin, createStaffCompany } from "../../../test/staff";
import { employeesByIds } from "./queries";

// #359, item 1: the employees of visits and payments are named on most pages (`assignees { id fullName }`). Their member,
// role, permissions and locations are read only when an operation asks for `membership`, and then for all at once.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const MEMBER_READ = /FROM "public"\."membership"/;

afterAll(async () => {
  await owner.$disconnect();
});

describe("employees named by id", () => {
  it("cost one query without their member, and one more transaction for all members when asked", async () => {
    const login = await createLogin(owner, "Rita Reference");
    const company = await createStaffCompany(owner, login);
    const context = await contextOf(company.id, login);
    const employee = await owner.employee.findFirstOrThrow({ where: { tenantId: company.id } });

    const { result: named, count } = await countQueries(() => withTenant(company.id, (tx) => employeesByIds(tx, context, [employee.id, employee.id])));
    expect(named.get(employee.id)).toMatchObject({ id: employee.id, fullName: employee.fullName });
    expect(count.statements.filter((text) => MEMBER_READ.test(text))).toEqual([]);

    const { result: member, count: asked } = await countQueries(async () => named.get(employee.id)!.membership);
    expect(member).toMatchObject({ id: employee.membershipId, name: employee.fullName, status: "ACTIVE", role: { key: "owner" } });
    expect(asked.transactions).toBe(1);
  });
});
