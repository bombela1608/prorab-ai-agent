import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { RequestContext } from "@/platform/context";
import { createDatabase } from "@/platform/db";
import { slugOfAddress } from "@/platform/company-address";
import { companyOfStaffSession } from "@/platform/graphql/endpoints";
import { createGraphQLServer } from "@/platform/graphql/server";
import { staffSchema } from "@/platform/graphql/staff/schema";
import { newId } from "@/platform/ids";
import { withRequestId } from "@/platform/request";
import { createCompany } from "../../../test/companies";
import { createLogin } from "../../../test/staff";
import { systemRoles } from "@/platform/permissions/roles";
import { TERMS_VERSION } from "@/app/terms/version";
import { createWorkspace } from "./workspace";
import { CLOSED_EVERY_DAY } from "./business-hours";

const owner = createDatabase(inject("ownerDatabaseUrl"));

afterAll(async () => {
  await owner.$disconnect();
});

type Company = { id: string; slug: string };

// A signed-in member of the company with all permissions, as MVP-B4 will make it. Until then only tests have one.
function staffClient(company: Company, permissions: string[] | "all" = "all") {
  const session: RequestContext = {
    tenantId: company.id,
    actor: { type: "member", id: newId() },
    requestId: newId(),
    now: new Date(),
    can: (p) => permissions === "all" || permissions.includes(p),
  };
  const server = createGraphQLServer({
    schema: staffSchema,
    endpoint: "/t/:slug/graphql",
    // As authenticateStaff: at the address of another or an unknown company, the login has no company.
    authenticate: async (request) => ({ ...session, tenantId: slugOfAddress(request.url) === company.slug ? company.id : "", now: new Date() }),
    companyOf: companyOfStaffSession,
  });
  const handle = withRequestId((request: Request) => server.handleRequest(request, {}));
  return async (query: string, variables: Record<string, unknown> = {}, options: { slug?: string; key?: string | null } = {}) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (options.key !== null) headers["Idempotency-Key"] = options.key ?? newId();
    const response = await handle(
      new Request(`http://localhost/t/${options.slug ?? company.slug}/graphql`, {
        method: "POST",
        headers,
        body: JSON.stringify({ query, variables }),
      }),
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- answers are checked field by field in each test
    return (await response.json()) as { data?: Record<string, any>; errors?: { extensions: { code: string } }[] };
  };
}

const ADDRESS = { line1: "1 Main St", city: "Seattle", region: "WA", postalCode: "98101", country: "US" };
const HOURS = {
  ...CLOSED_EVERY_DAY,
  weekly: { ...CLOSED_EVERY_DAY.weekly, mon: [{ from: "09:00", to: "12:00" }, { from: "13:00", to: "17:00" }] },
  exceptions: [{ date: "2026-12-25", name: "Christmas", hours: [] }],
};

const SAVE = `mutation Save($id: ID, $input: LocationInput!, $version: Int) {
  locationSave(id: $id, input: $input, version: $version) {
    location { id name version address { city } timeZone businessHours archivedAt }
    errors { code reason field }
  }
}`;
const ARCHIVE = `mutation Archive($id: ID!, $version: Int) {
  locationArchive(id: $id, version: $version) { location { id archivedAt version } errors { code reason } }
}`;

const input = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  address: ADDRESS,
  timeZone: "America/Los_Angeles",
  businessHours: HOURS,
  ...extra,
});

let alpha: Company;
let beta: Company;

beforeAll(async () => {
  alpha = await createCompany(owner);
  beta = await createCompany(owner);
});

// #14: a company with one address, asked for by many logins at once, without a database error for the others.
describe("creating a company with an address that others ask for at the same moment", () => {
  const ROUNDS = 10;
  const REQUESTS = 8;
  const ADDRESS = { line1: "12 Main St", line2: "", city: "Chicago", region: "IL", postalCode: "60601", country: "US" };

  it(`gives one company and "taken" to every other request, in ${ROUNDS} rounds of ${REQUESTS}`, { timeout: 120_000 }, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const logins = await Promise.all(Array.from({ length: REQUESTS }, (_, index) => createLogin(owner, `Racer ${index}`)));
      const slug = `race-${newId().slice(-12)}`;
      const input = { legalName: "Race Repairs", slug, industry: "other", country: "US", timeZone: "America/Chicago", currency: "USD", acceptedTermsVersion: TERMS_VERSION, address: ADDRESS };
      const answers = await Promise.all(logins.map((login) => createWorkspace({ userId: login.userId, email: login.email, fullName: login.fullName, ip: null }, input)));
      expect(answers.filter((answer) => answer.workspace).length).toBe(1);
      expect(answers.flatMap((answer) => answer.errors.map((error) => error.reason)).sort()).toEqual(Array(REQUESTS - 1).fill("taken"));
    }
  });
});

describe("tenant and settings", () => {
  it("returns the company of the address with its status in upper case", async () => {
    const result = await staffClient(alpha)("{ tenant { id slug status currency isDemo } }");
    expect(result.data?.tenant).toEqual({ id: alpha.id, slug: alpha.slug, status: "ACTIVE", currency: "USD", isDemo: false });
  });

  it("answers NOT_FOUND for the address of another company or an unknown one", async () => {
    for (const slug of [beta.slug, "nobody-has-this"]) {
      const result = await staffClient(alpha)("{ tenant { id } }", {}, { slug });
      expect(result.errors?.[0].extensions.code).toBe("NOT_FOUND");
    }
  });

  it("lists the settings with their defaults and stores a new value", async () => {
    const client = staffClient(alpha);
    expect((await client("{ settings { key value } }")).data?.settings).toEqual([
      { key: "onboarding.closed", value: false },
      { key: "company.contact", value: { phone: "", email: "" } },
      { key: "reminders.visits", value: true },
      { key: "reminders.invoices", value: true },
      { key: "orders.cancellation", value: { freeHours: 24, late: "ask", fee: 0, taxed: false } },
      { key: "messages.send", value: false },
      { key: "receipts.send", value: false },
    ]);
    const set = await client('mutation { tenantSettingSet(key: "onboarding.closed", value: true) { tenantSetting { key value } errors { code } } }');
    expect(set.data?.tenantSettingSet).toEqual({ tenantSetting: { key: "onboarding.closed", value: true }, errors: [] });
    expect((await client("{ settings { key value } }")).data?.settings).toContainEqual({ key: "onboarding.closed", value: true });
  });

  it("switches the reminders of visits and of invoices off one by one, and refuses a value that is not true or false (PILOT-F7)", async () => {
    const client = staffClient(alpha);
    const SET = "mutation($key: String!, $value: JSON!) { tenantSettingSet(key: $key, value: $value) { tenantSetting { key value } errors { code field } } }";
    expect((await client(SET, { key: "reminders.invoices", value: false })).data?.tenantSettingSet).toEqual({ tenantSetting: { key: "reminders.invoices", value: false }, errors: [] });
    const settings = (await client("{ settings { key value } }")).data?.settings;
    expect(settings).toContainEqual({ key: "reminders.invoices", value: false });
    expect(settings).toContainEqual({ key: "reminders.visits", value: true });
    expect((await client(SET, { key: "reminders.visits", value: "off" })).data?.tenantSettingSet.errors).toEqual([{ code: "VALIDATION", field: ["value"] }]);
    await client(SET, { key: "reminders.invoices", value: true });
  });

  // PILOT-B8: only an owner decides that the customers of the company get messages; an admin has tenant.manage only.
  it("lets only an owner switch messages to customers on or off", async () => {
    const SET = "mutation($key: String!, $value: JSON!) { tenantSettingSet(key: $key, value: $value) { tenantSetting { key value } errors { code reason field } } }";
    const admin = systemRoles().Admin.map((grant) => grant.permission);
    expect(admin).toContain("tenant.manage");
    const refused = await staffClient(alpha, admin)(SET, { key: "messages.send", value: true });
    expect(refused.data?.tenantSettingSet).toEqual({ tenantSetting: null, errors: [{ code: "FORBIDDEN", reason: "owner_only", field: ["key"] }] });
    const owners = systemRoles().Owner.map((grant) => grant.permission);
    const client = staffClient(alpha, owners);
    expect((await client("{ settings { key value } }")).data?.settings).toContainEqual({ key: "messages.send", value: false });
    // The admin still changes the other settings.
    expect((await staffClient(alpha, admin)(SET, { key: "reminders.visits", value: true })).data?.tenantSettingSet.errors).toEqual([]);
    expect((await client(SET, { key: "messages.send", value: true })).data?.tenantSettingSet).toEqual({ tenantSetting: { key: "messages.send", value: true }, errors: [] });
    await client(SET, { key: "messages.send", value: false });
  });

  // #243: the phone and email of the company, both optional, shown to its customers.
  it("stores the phone and email of the company trimmed, clears them with an empty text, and refuses a wrong or too long one", async () => {
    const client = staffClient(beta);
    const SET = "mutation($key: String!, $value: JSON!) { tenantSettingSet(key: $key, value: $value) { tenantSetting { key value } errors { code field } } }";
    const key = "company.contact";
    const saved = await client(SET, { key, value: { phone: " +1 (312) 555-0100 ", email: "office@bright.example" } });
    expect(saved.data?.tenantSettingSet).toEqual({ tenantSetting: { key, value: { phone: "+1 (312) 555-0100", email: "office@bright.example" } }, errors: [] });
    for (const value of [
      { phone: "call me", email: "" },
      { phone: "1".repeat(31), email: "" },
      { phone: "", email: "office@" },
      { phone: "", email: `${"a".repeat(250)}@b.co` },
      { phone: "" },
    ]) {
      expect((await client(SET, { key, value })).data?.tenantSettingSet.errors, JSON.stringify(value)).toEqual([{ code: "VALIDATION", field: ["value"] }]);
    }
    expect((await client(SET, { key, value: { phone: "+1 (312) 555-0100", email: "" } })).data?.tenantSettingSet.errors).toEqual([]);
    expect((await client("{ settings { key value } }")).data?.settings).toContainEqual({ key, value: { phone: "+1 (312) 555-0100", email: "" } });
  });

  it("refuses an unknown key and a value of the wrong type with VALIDATION", async () => {
    const client = staffClient(alpha);
    const unknown = await client('mutation { tenantSettingSet(key: "plan.price", value: 1) { errors { code field } } }');
    expect(unknown.data?.tenantSettingSet.errors).toEqual([{ code: "VALIDATION", field: ["key"] }]);
    const wrong = await client('mutation { tenantSettingSet(key: "onboarding.closed", value: "yes") { errors { code field } } }');
    expect(wrong.data?.tenantSettingSet.errors).toEqual([{ code: "VALIDATION", field: ["value"] }]);
  });

  it("answers FORBIDDEN without the permission", async () => {
    const result = await staffClient(alpha, ["location.read"])("{ tenant { id } }");
    expect(result.errors?.[0].extensions.code).toBe("FORBIDDEN");
  });
});

describe("locations", () => {
  it("creates a location, lists it, and changes it with the right version", async () => {
    const company = await createCompany(owner);
    const client = staffClient(company);
    const created = (await client(SAVE, { input: input("North") })).data?.locationSave;
    expect(created.errors).toEqual([]);
    expect(created.location).toMatchObject({ name: "North", version: 1, address: { city: "Seattle" }, businessHours: HOURS });

    const list = await client("{ locations { nodes { id name } totalCount pageInfo { hasNextPage } } }");
    expect(list.data?.locations).toEqual({ nodes: [{ id: created.location.id, name: "North" }], totalCount: 1, pageInfo: { hasNextPage: false } });

    const changed = (await client(SAVE, { id: created.location.id, version: 1, input: input("North Branch") })).data?.locationSave;
    expect(changed.location).toMatchObject({ name: "North Branch", version: 2 });
  });

  it("returns CONFLICT with version_old and the current record for an old version", async () => {
    const company = await createCompany(owner);
    const client = staffClient(company);
    const created = (await client(SAVE, { input: input("East") })).data?.locationSave.location;
    await client(SAVE, { id: created.id, version: 1, input: input("East 2") });
    const stale = (await client(SAVE, { id: created.id, version: 1, input: input("East 3") })).data?.locationSave;
    expect(stale.errors).toEqual([{ code: "CONFLICT", reason: "version_old", field: null }]);
    expect(stale.location).toMatchObject({ name: "East 2", version: 2 });
  });

  it("refuses a name that another location has", async () => {
    const company = await createCompany(owner);
    const client = staffClient(company);
    await client(SAVE, { input: input("West") });
    const again = (await client(SAVE, { input: input("West") })).data?.locationSave;
    expect(again.errors).toEqual([{ code: "VALIDATION", reason: "taken", field: ["input", "name"] }]);
  });

  it("answers NOT_FOUND for a location of another company", async () => {
    const betaLocation = (await staffClient(beta)(SAVE, { input: input("Beta Only") })).data?.locationSave.location;
    const save = (await staffClient(alpha)(SAVE, { id: betaLocation.id, input: input("Stolen") })).data?.locationSave;
    expect(save.errors).toEqual([{ code: "NOT_FOUND", reason: null, field: ["id"] }]);
    const archive = (await staffClient(alpha)(ARCHIVE, { id: betaLocation.id })).data?.locationArchive;
    expect(archive.errors).toEqual([{ code: "NOT_FOUND", reason: null }]);
    const list = await staffClient(alpha)("{ locations { nodes { id } } }");
    expect(list.data?.locations.nodes.map((n: { id: string }) => n.id)).not.toContain(betaLocation.id);
  });

  it("keeps the last location and archives another one", async () => {
    const company = await createCompany(owner);
    const client = staffClient(company);
    const first = (await client(SAVE, { input: input("One") })).data?.locationSave.location;
    const last = (await client(ARCHIVE, { id: first.id })).data?.locationArchive;
    expect(last.errors).toEqual([{ code: "GUARD_FAILED", reason: "last_location" }]);

    await client(SAVE, { input: input("Two") });
    const archived = (await client(ARCHIVE, { id: first.id })).data?.locationArchive;
    expect(archived.errors).toEqual([]);
    expect(archived.location.archivedAt).toBeTruthy();
  });

  it("needs the address", async () => {
    const company = await createCompany(owner);
    const result = await staffClient(company)(SAVE, { input: { ...input("No Address"), address: null } });
    expect(result.errors?.[0].extensions.code).toBe("VALIDATION");
  });

  it.each([
    ["an end before the start", { mon: [{ from: "17:00", to: "09:00" }] }, ["input", "businessHours", "weekly", "mon", "0", "to"], "after_midnight"],
    ["overlapping intervals", { tue: [{ from: "09:00", to: "13:00" }, { from: "12:00", to: "17:00" }] }, ["input", "businessHours", "weekly", "tue", "1", "from"], "overlap"],
    ["24:00 as a start", { wed: [{ from: "24:00", to: "24:00" }] }, ["input", "businessHours", "weekly", "wed", "0", "from"], "invalid"],
  ])("refuses opening hours with %s", async (_name, days, field, reason) => {
    const company = await createCompany(owner);
    const hours = { ...HOURS, weekly: { ...HOURS.weekly, ...days } };
    const result = (await staffClient(company)(SAVE, { input: input("Hours", { businessHours: hours }) })).data?.locationSave;
    expect(result.errors).toEqual([expect.objectContaining({ code: "VALIDATION", field, reason })]);
  });

  it("accepts 24:00 as the end of a day", async () => {
    const company = await createCompany(owner);
    const hours = { ...HOURS, weekly: { ...HOURS.weekly, sat: [{ from: "18:00", to: "24:00" }] } };
    const result = (await staffClient(company)(SAVE, { input: input("Late", { businessHours: hours }) })).data?.locationSave;
    expect(result.errors).toEqual([]);
  });

  it("refuses a time zone that does not exist", async () => {
    const company = await createCompany(owner);
    const result = (await staffClient(company)(SAVE, { input: input("Mars", { timeZone: "Mars/Olympus" }) })).data?.locationSave;
    expect(result.errors).toEqual([expect.objectContaining({ code: "VALIDATION", field: ["input", "timeZone"] })]);
  });
});
