import { afterAll, describe, expect, inject, it } from "vitest";
import { provisionCompany } from "@/modules/company";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { isDemoCompany } from "./demo";

// isDemoCompany (PILOT-B11): a company that is not seen yet counts as a copy of the demo company and is not kept, so a
// worker that asks before the row of a copy is committed never calls a paid service later.

const database = createDatabase(inject("databaseUrl"));

afterAll(async () => {
  await database.$disconnect();
});

describe("isDemoCompany", () => {
  it("counts a company without a row as a copy, and answers by the row once it is there", async () => {
    const id = newId();
    expect(await isDemoCompany(id)).toBe(true);
    const slug = `test-${id.slice(-12)}`;
    await provisionCompany({ id, slug, legalName: `Company ${slug}`, industry: "home_services", country: "US", timeZone: "America/Los_Angeles", currency: "USD" }, { database });
    expect(await isDemoCompany(id)).toBe(false);
  });
});
