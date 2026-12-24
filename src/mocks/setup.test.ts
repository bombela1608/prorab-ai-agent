import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { addDays, dateInZone } from "@/platform/time/zones";
import { mockSession, mockStaffSchema, resetMock } from "./api";
import type { RoleName } from "./roles";

async function run(query: string, variables: Record<string, unknown> = {}, slug = "beta", role: RoleName = "Owner") {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession(slug, role), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  if (result.errors) throw result.errors[0];
  return JSON.parse(JSON.stringify(result.data)) as Record<string, never>;
}

const STEPS = "{ onboarding { key done } }";
const steps = async (slug = "beta") => Object.fromEntries(((await run(STEPS, {}, slug)).onboarding as { key: string; done: boolean }[]).map((step) => [step.key, step.done]));

const LOCATIONS = "{ locations { nodes { id name version address { city } timeZone businessHours archivedAt } } }";
const SAVE_LOCATION =
  "mutation($id: ID, $input: LocationInput!, $version: Int) { locationSave(id: $id, input: $input, version: $version) { location { id name version } errors { code reason field } } }";
const ARCHIVE_LOCATION = "mutation($id: ID!) { locationArchive(id: $id) { location { id archivedAt } errors { code reason } } }";
const SAVE_SERVICE =
  "mutation($id: ID, $input: CatalogItemInput!) { catalogItemSave(id: $id, input: $input) { catalogItem { id name durationMinutes basePrice { amount currency } } errors { code reason field } } }";
const SAVE_TAX =
  "mutation($rate: Decimal!, $validFrom: Date!) { taxRateSave(jurisdiction: \"US\", taxCategory: \"standard\", rate: $rate, validFrom: $validFrom) { taxRate { id rate validFrom } errors { code reason field } } }";

const CLOSED = { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] };
const ADDRESS = { line1: "1 Pine St", city: "Boston", region: "MA", postalCode: "02101", country: "US" };
const location = (weekly: Record<string, unknown> = {}) => ({ name: "Main", address: ADDRESS, timeZone: "America/New_York", businessHours: { weekly: { ...CLOSED, ...weekly }, exceptions: [] } });
const service = { kind: "SERVICE", name: "Window cleaning", unit: "visit", durationMinutes: 90, price: { amount: "12000", currency: "USD" } };

beforeEach(() => resetMock());

describe("start steps", () => {
  it("are open in a new company and done in alpha", async () => {
    expect(await steps()).toEqual({ location: false, services: false, tax: false, team: false });
    expect(await steps("alpha")).toEqual({ location: true, services: true, tax: true, team: true });
  });

  it("are done when the owner saves the location and tax once, and adds a service and an employee", async () => {
    const [{ id, version }] = ((await run(LOCATIONS)).locations as { nodes: { id: string; version: number }[] }).nodes;
    await run(SAVE_LOCATION, { id, version, input: location({ mon: [{ from: "09:00", to: "17:00" }] }) });
    await run(SAVE_TAX, { rate: "0", validFrom: "2026-12-16" });
    await run(SAVE_SERVICE, { input: service });
    await run('mutation { employeeSave(input: { fullName: "Ivy Long" }) { errors { code } } }');
    expect(await steps()).toEqual({ location: true, services: true, tax: true, team: true });
  });
});

describe("the card Getting started", () => {
  const card = async (slug = "beta", role: RoleName = "Owner") =>
    (await run("{ gettingStarted { hidden steps { key done } } }", {}, slug, role)).gettingStarted as { hidden: boolean; steps: { key: string; done: boolean }[] };
  const done = async (slug = "beta") => (await card(slug)).steps.filter((step) => step.done).map((step) => step.key);

  it("counts the steps from the records, as the server", async () => {
    expect(await done()).toEqual([]);
    await run("mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { errors { code } } }", { input: service });
    expect(await done()).toEqual(["SERVICE"]);
    expect(await done("alpha")).toEqual(["COMPANY", "SERVICE", "TEAM", "CUSTOMER", "CHAT", "INVOICE"]);
  });

  it("stays hidden after Hide for the person who hid it only", async () => {
    // Roles other than the owner exist in alpha.
    const hide = await run("mutation { gettingStartedHide { gettingStarted { hidden } errors { code } } }", {}, "alpha");
    expect(hide.gettingStartedHide).toEqual({ gettingStarted: { hidden: true }, errors: [] });
    expect((await card("alpha")).hidden).toBe(true);
    expect((await card("alpha", "Admin")).hidden).toBe(false);
  });

  it("is refused without tenant.manage", async () => {
    await expect(card("alpha", "Operations")).rejects.toThrow();
  });
});

describe("a new company", () => {
  it("has the location Main without address, open Monday to Friday 09:00 to 17:00, and a tax rate of 0", async () => {
    const { nodes } = (await run(LOCATIONS)).locations as { nodes: { address: unknown; businessHours: { weekly: unknown } }[] };
    expect(nodes).toHaveLength(1);
    expect(nodes[0].address).toBeNull();
    const office = [{ from: "09:00", to: "17:00" }];
    expect(nodes[0].businessHours.weekly).toEqual({ ...CLOSED, mon: office, tue: office, wed: office, thu: office, fri: office });
    expect((await run("{ taxRates { rate } }")).taxRates).toEqual([{ rate: "0" }]);
  });
});

describe("opening hours", () => {
  it.each([
    ["overlapping intervals", { tue: [{ from: "09:00", to: "13:00" }, { from: "12:00", to: "17:00" }] }, ["input", "businessHours", "weekly", "tue", "1", "from"], "overlap"],
    ["work past midnight", { fri: [{ from: "22:00", to: "02:00" }] }, ["input", "businessHours", "weekly", "fri", "0", "to"], "after_midnight"],
  ])("refuse %s with the reason", async (_name, weekly, field, reason) => {
    const result = (await run(SAVE_LOCATION, { input: location(weekly) })).locationSave as { errors: unknown[] };
    expect(result.errors).toEqual([{ code: "VALIDATION", reason, field }]);
  });

  it("refuse a second location with the same name", async () => {
    await run(SAVE_LOCATION, { input: location() });
    const result = (await run(SAVE_LOCATION, { input: location() })).locationSave as { errors: unknown[] };
    expect(result.errors).toEqual([{ code: "VALIDATION", reason: "taken", field: ["input", "name"] }]);
  });
});

describe("locations", () => {
  it("keep the last one", async () => {
    const [{ id }] = ((await run(LOCATIONS)).locations as { nodes: { id: string }[] }).nodes;
    const result = (await run(ARCHIVE_LOCATION, { id })).locationArchive as { errors: unknown[] };
    expect(result.errors).toEqual([{ code: "GUARD_FAILED", reason: "last_location" }]);
  });

  it("archive one of two, which then stays in the list with its archive time, as on the server", async () => {
    const second = ((await run(SAVE_LOCATION, { input: { ...location(), name: "South" } })).locationSave as { location: { id: string } }).location;
    expect(((await run(ARCHIVE_LOCATION, { id: second.id })).locationArchive as { errors: unknown[] }).errors).toEqual([]);
    const nodes = ((await run(LOCATIONS)).locations as { nodes: { id: string; archivedAt: string | null }[] }).nodes;
    expect(nodes.filter((node) => !node.archivedAt)).toHaveLength(1);
    expect(nodes.find((node) => node.id === second.id)?.archivedAt).not.toBeNull();
  });
});

describe("services", () => {
  it("need a name, a duration and a price, which can be zero", async () => {
    const refused = (await run(SAVE_SERVICE, { input: { ...service, name: " ", durationMinutes: null, price: null } })).catalogItemSave as { errors: { field: string[] }[] };
    expect(refused.errors.map((error) => error.field.join("."))).toEqual(["input.name", "input.durationMinutes", "input.price"]);
    const free = (await run(SAVE_SERVICE, { input: { ...service, price: { amount: "0", currency: "USD" } } })).catalogItemSave as { errors: unknown[] };
    expect(free.errors).toEqual([]);
  });

  it("take the price as the base price", async () => {
    const saved = (await run(SAVE_SERVICE, { input: service })).catalogItemSave as { catalogItem: unknown };
    expect(saved.catalogItem).toMatchObject({ name: "Window cleaning", durationMinutes: 90, basePrice: { amount: "12000", currency: "USD" } });
  });
});

describe("tax", () => {
  it("keeps earlier rates, newest first, and replaces a rate of the same first day", async () => {
    // A first day after today, as a fixed 2027-01-01 was until that day: the rate of a new company starts today.
    const later = addDays(dateInZone(new Date(), "UTC"), 30);
    await run(SAVE_TAX, { rate: "0.08875", validFrom: later });
    await run(SAVE_TAX, { rate: "0.0875", validFrom: later });
    const rates = (await run("{ taxRates { rate validFrom } }")).taxRates as { rate: string; validFrom: string }[];
    expect(rates[0]).toEqual({ rate: "0.0875", validFrom: later });
    expect(rates).toHaveLength(2);
  });

  it("refuses 100 % and more", async () => {
    const result = (await run(SAVE_TAX, { rate: "1", validFrom: "2027-01-01" })).taxRateSave as { errors: unknown[] };
    expect(result.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["rate"] }]);
  });
});

describe("closing the start list", () => {
  it("is stored under onboarding.closed and refuses other keys", async () => {
    await run('mutation { tenantSettingSet(key: "onboarding.closed", value: true) { errors { code } } }');
    expect((await run("{ settings { key value } }")).settings).toContainEqual({ key: "onboarding.closed", value: true });
    const other = (await run('mutation { tenantSettingSet(key: "theme", value: 1) { errors { code reason field } } }')).tenantSettingSet as { errors: unknown[] };
    expect(other.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["key"] }]);
  });
});

// #243: the phone and email of the company, one setting, checked as on the server.
describe("the phone and email of the company", () => {
  it("are empty at first, stored trimmed, and refused when not valid", async () => {
    const SET = "mutation($value: JSON!) { tenantSettingSet(key: \"company.contact\", value: $value) { tenantSetting { value } errors { code field } } }";
    expect((await run("{ settings { key value } }")).settings).toContainEqual({ key: "company.contact", value: { phone: "", email: "" } });
    expect((await run(SET, { value: { phone: "call", email: "" } })).tenantSettingSet).toEqual({ tenantSetting: null, errors: [{ code: "VALIDATION", field: ["value"] }] });
    await run(SET, { value: { phone: " (617) 555-0101 ", email: "hi@beta.example" } });
    expect((await run("{ settings { key value } }")).settings).toContainEqual({ key: "company.contact", value: { phone: "(617) 555-0101", email: "hi@beta.example" } });
  });
});

describe("today's visits", () => {
  it("are the visits of alpha within the period, in order", async () => {
    const from = new Date(Date.now() - 86_400_000).toISOString();
    const to = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const visits = ((await run("query($p: DateTimeRange!) { appointments(period: $p) { nodes { startsAt } } }", { p: { from, to } }, "alpha")).appointments as { nodes: { startsAt: string }[] }).nodes;
    expect(visits.length).toBeGreaterThan(0);
    expect(visits.map((visit) => visit.startsAt)).toEqual([...visits.map((visit) => visit.startsAt)].sort());
    const none = (await run("query($p: DateTimeRange!) { appointments(period: $p) { nodes { id } } }", { p: { from: "2020-01-01T00:00:00Z", to: "2020-01-02T00:00:00Z" } }, "alpha")).appointments as { nodes: unknown[] };
    expect(none.nodes).toEqual([]);
  });
});

// #182: where the mock answered differently from the server (src/modules/company, catalog), the pages were not tested
// as they run.
describe("as the server answers", () => {
  const SAVE_SKU =
    "mutation($id: ID, $input: CatalogItemInput!) { catalogItemSave(id: $id, input: $input) { catalogItem { id } errors { code reason field } } }";
  const ITEMS = "query($search: String) { catalogItems(search: $search) { nodes { name } } }";
  const ROLES = "{ roles { id name } }";
  const INVITE = "mutation($email: String!, $roleId: ID!) { memberInvite(email: $email, roleId: $roleId) { errors { code } } }";

  it("lists locations newest first", async () => {
    await run(SAVE_LOCATION, { input: { ...location(), name: "Zed Street" } });
    const nodes = ((await run(LOCATIONS)).locations as { nodes: { name: string }[] }).nodes;
    expect(nodes.map((node) => node.name)).toEqual(["Zed Street", "Main"]);
  });

  it("refuses the name of an archived location", async () => {
    const south = ((await run(SAVE_LOCATION, { input: { ...location(), name: "South" } })).locationSave as { location: { id: string } }).location;
    await run(ARCHIVE_LOCATION, { id: south.id });
    const again = (await run(SAVE_LOCATION, { input: { ...location(), name: "South" } })).locationSave as { errors: unknown[] };
    expect(again.errors).toEqual([{ code: "VALIDATION", reason: "taken", field: ["input", "name"] }]);
  });

  it("refuses a taken SKU and a price in another currency with the reasons of the server", async () => {
    const first = (await run(SAVE_SKU, { input: { ...service, sku: "WIN-1" } })).catalogItemSave as { catalogItem: { id: string }; errors: unknown[] };
    expect(first.errors).toEqual([]);
    const taken = (await run(SAVE_SKU, { input: { ...service, name: "Other", sku: " WIN-1 " } })).catalogItemSave as { errors: unknown[] };
    expect(taken.errors).toEqual([{ code: "VALIDATION", reason: "taken", field: ["input", "sku"] }]);
    expect(((await run(SAVE_SKU, { id: first.catalogItem.id, input: { ...service, sku: "WIN-1" } })).catalogItemSave as { errors: unknown[] }).errors).toEqual([]);
    const euro = (await run(SAVE_SKU, { input: { ...service, price: { amount: "100", currency: "EUR" } } })).catalogItemSave as { errors: unknown[] };
    expect(euro.errors).toEqual([{ code: "VALIDATION", reason: "wrong_currency", field: ["input", "price"] }]);
  });

  it("finds a service by its SKU", async () => {
    await run(SAVE_SKU, { input: { ...service, sku: "WIN-1" } });
    expect(((await run(ITEMS, { search: "win-1" })).catalogItems as { nodes: unknown[] }).nodes).toEqual([{ name: "Window cleaning" }]);
  });

  it("counts an invitation as the team step", async () => {
    const roleId = ((await run(ROLES)).roles as { id: string; name: string }[]).find((role) => role.name === "Specialist")!.id;
    expect(((await run(INVITE, { email: "ivy@beta.example", roleId })).memberInvite as { errors: unknown[] }).errors).toEqual([]);
    expect((await steps()).team).toBe(true);
  });
});

// The switches of customer messages (#656, #667): off by default, and only the owner turns them on or off.
describe("customer messages", () => {
  const SET = "mutation($key: String!, $value: JSON!) { tenantSettingSet(key: $key, value: $value) { tenantSetting { key value } errors { code } } }";
  const valueOf = async (key: string, role: RoleName = "Owner") => ((await run("{ settings { key value } }", {}, "alpha", role)).settings as { key: string; value: unknown }[]).find((entry) => entry.key === key)?.value;

  it("are off by default, and the owner turns each on and off", async () => {
    for (const key of ["messages.send", "receipts.send"]) {
      expect(await valueOf(key)).toBe(false);
      expect((await run(SET, { key, value: true }, "alpha")).tenantSettingSet).toEqual({ tenantSetting: { key, value: true }, errors: [] });
      expect(await valueOf(key, "Admin")).toBe(true);
      await run(SET, { key, value: false }, "alpha");
      expect(await valueOf(key)).toBe(false);
    }
  });

  it("refuse an admin, who may change other settings", async () => {
    // As the server: a FORBIDDEN error of the payload.
    for (const key of ["messages.send", "receipts.send"]) {
      expect((await run(SET, { key, value: true }, "alpha", "Admin")).tenantSettingSet).toMatchObject({ tenantSetting: null, errors: [{ code: "FORBIDDEN" }] });
    }
    expect(await valueOf("messages.send")).toBe(false);
    expect((await run(SET, { key: "reminders.visits", value: false }, "alpha", "Admin")).tenantSettingSet).toMatchObject({ errors: [] });
  });
});
