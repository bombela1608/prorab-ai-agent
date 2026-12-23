import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { isCurrentDemo } from "./graphql";

// PILOT-F11: demoRecords gives the tour the ids of its records only in the current copy of the demo company. The ids
// themselves are tested with a copy in demo.test.ts ("has the records of the tour").

const owner = createDatabase(inject("ownerDatabaseUrl"));
const QUERY = "{ demoRecords { order quote invoice conversation visit customer } }";
let founder: TestLogin;
let company: { id: string; slug: string };

beforeAll(async () => {
  founder = await createLogin(owner, "Rita Records");
  company = await createStaffCompany(owner, founder);
});

afterAll(async () => {
  await owner.$disconnect();
});

describe("demoRecords", () => {
  it("is null in a company that is not the demo", async () => {
    const answer = await staff(company.slug, founder.cookie, QUERY);
    expect(answer.errors).toBeUndefined();
    expect(answer.data!.demoRecords).toBeNull();
  });

  it("is null in a demo company that is not the current copy, such as an old one", async () => {
    await owner.tenant.update({ where: { id: company.id }, data: { isDemo: true } });
    try {
      const answer = await staff(company.slug, founder.cookie, QUERY);
      expect(answer.errors).toBeUndefined();
      expect(answer.data!.demoRecords).toBeNull();
    } finally {
      await owner.tenant.update({ where: { id: company.id }, data: { isDemo: false } });
    }
  });

  it("knows the current copy by the address of the demo", () => {
    expect(isCurrentDemo({ isDemo: true, slug: "demo" })).toBe(true);
    expect(isCurrentDemo({ isDemo: true, slug: "demo-old-20261222" })).toBe(false);
    expect(isCurrentDemo({ isDemo: false, slug: "demo" })).toBe(false);
  });
});
