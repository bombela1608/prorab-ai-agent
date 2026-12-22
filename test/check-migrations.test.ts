import { Client } from "pg";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { demoRoleProblems } from "../scripts/check-migrations";

// PILOT-B11 (#581): `npm run check` fails if a migration adds a company table without the rights of app_demo.

const client = new Client({ connectionString: inject("ownerDatabaseUrl") });

/** The problems, without the tables of other test files, such as `test_event_result`, which start with `test_`. */
const problems = async () => (await demoRoleProblems(client)).filter((problem) => !problem.startsWith("test_"));

beforeAll(() => client.connect());
afterAll(() => client.end());

it("finds no problem in the migrations", async () => {
  expect(await problems()).toEqual([]);
});

it("names a company table that skips apply_tenant_policy", async () => {
  await client.query("begin");
  try {
    await client.query("create table check_demo_skipped (id uuid primary key, tenant_id uuid not null)");
    await client.query("alter table check_demo_skipped enable row level security");
    await client.query("create policy tenant_isolation on check_demo_skipped to app_runtime using (tenant_id = app_tenant_id())");
    await client.query("grant select, insert on check_demo_skipped to app_runtime");
    expect(await problems()).toEqual(["check_demo_skipped: app_runtime may select it, app_demo may not"]);
    await client.query("grant select on check_demo_skipped to app_demo");
    expect(await problems()).toEqual(["check_demo_skipped: it has row-level security and no policy for app_demo"]);
    await client.query("select apply_demo_policy('check_demo_skipped')");
    expect(await problems()).toEqual([]);
    await client.query("grant update (tenant_id) on check_demo_skipped to app_demo");
    expect(await problems()).toEqual(["check_demo_skipped: app_demo may change a column of it"]);
  } finally {
    await client.query("rollback");
  }
});

it("names a table that app_demo may change", async () => {
  await client.query("begin");
  try {
    await client.query("grant insert on location to app_demo");
    expect(await problems()).toContain("location: app_demo may change it");
  } finally {
    await client.query("rollback");
  }
});
