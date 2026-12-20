import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { dateInZone } from "@/platform/time/zones";
import { SERVICE_DURATION_MAX_MINUTES } from "./rules";
import { PRICING_EXAMPLES } from "../../../test/pricing-examples";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";

// MVP-B6, part catalog, through the staff endpoint with a session: services, prices, tax, pricing and onboarding.

const owner = createDatabase(inject("ownerDatabaseUrl"));

afterAll(async () => {
  await owner.$disconnect();
});

/** The time zone of the companies of test/staff.ts. */
const ZONE = "America/Chicago";

const ITEM = "catalogItem { id name unit durationMinutes kind version archivedAt basePrice { amount currency } }";
const SAVE = `mutation($id: ID, $input: CatalogItemInput!, $version: Int) { catalogItemSave(id: $id, input: $input, version: $version) { ${ITEM} errors { code reason field } } }`;
const ARCHIVE = `mutation($id: ID!) { catalogItemArchive(id: $id) { ${ITEM} errors { code reason } } }`;
const TAX = `mutation($id: ID, $rate: Decimal!, $validFrom: Date!, $version: Int) { taxRateSave(id: $id, jurisdiction: "US", taxCategory: "standard", rate: $rate, validFrom: $validFrom, version: $version) { taxRate { id rate validFrom version } errors { code reason field } } }`;
const TAX_IN = `mutation($jurisdiction: String!, $rate: Decimal!, $validFrom: Date!) { taxRateSave(jurisdiction: $jurisdiction, taxCategory: "standard", rate: $rate, validFrom: $validFrom) { taxRate { id } errors { code reason field } } }`;
const RATES = "{ taxRates { id rate validFrom jurisdiction taxCategory } }";
const LISTS = "{ priceLists { nodes { name currency prices { item { name } amount { amount } minQuantity } } } }";
const PRICING = `query($input: PricingInput!) { pricing(input: $input) { lines { description quantity unitPrice { amount } discount { amount } taxRate total { amount } } subtotal { amount } discount { amount } tax { amount } total { amount } } }`;
const ONBOARDING = "{ onboarding { key done url title } }";
const LIST_SAVE = `mutation($id: ID, $input: PriceListInput!) { priceListSave(id: $id, input: $input) { priceList { id name } errors { code reason field } } }`;
const LIST_IDS = "{ priceLists { nodes { id name } } }";

const service = (name: string, amount: number, extra: Record<string, unknown> = {}) => ({ kind: "SERVICE", name, unit: "visit", durationMinutes: 60, price: { amount: String(amount), currency: "USD" }, ...extra });

let founder: TestLogin;
let company: { id: string; slug: string };
const run = (query: string, variables: Record<string, unknown> = {}, login: TestLogin = founder) => staff(company.slug, login.cookie, query, variables);
const today = () => dateInZone(new Date(), ZONE);

beforeAll(async () => {
  founder = await createLogin(owner, "Cora Catalog");
  company = await createStaffCompany(owner, founder);
});

describe("a new company", () => {
  it("has the price list Standard, a tax rate of 0% from today, and only the step of the address done", async () => {
    const lists = await run(LISTS);
    expect(lists.data!.priceLists.nodes).toEqual([{ name: "Standard", currency: "USD", prices: [] }]);
    const rates = await run(RATES);
    expect(rates.data!.taxRates).toEqual([{ id: expect.any(String), rate: "0", validFrom: today(), jurisdiction: "US", taxCategory: "standard" }]);
    const steps = await run(ONBOARDING);
    expect(steps.data!.onboarding).toEqual([
      // The address was given when the company was created (#234).
      { key: "location", done: true, url: `/t/${company.slug}/settings/locations`, title: "Address and opening hours" },
      { key: "services", done: false, url: `/t/${company.slug}/services`, title: "Services and prices" },
      { key: "tax", done: false, url: `/t/${company.slug}/settings/tax`, title: "Tax" },
      { key: "team", done: false, url: `/t/${company.slug}/team/employees`, title: "Team" },
    ]);
  });
});

describe("services", () => {
  it("need a name, a unit, a duration and a price, which can be zero", async () => {
    const empty = await run(SAVE, { input: { kind: "SERVICE", name: " ", unit: "", price: null } });
    expect(empty.data!.catalogItemSave.errors).toEqual([
      { code: "VALIDATION", reason: "required", field: ["input", "name"] },
      { code: "VALIDATION", reason: "required", field: ["input", "unit"] },
      { code: "VALIDATION", reason: "required", field: ["input", "durationMinutes"] },
      { code: "VALIDATION", reason: "required", field: ["input", "price"] },
    ]);
    const product = await run(SAVE, { input: { ...service("Filter", 500), kind: "PRODUCT" } });
    expect(product.data!.catalogItemSave.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "kind"] }]);
    const euro = await run(SAVE, { input: service("Check", 100, { price: { amount: "100", currency: "EUR" } }) });
    expect(euro.data!.catalogItemSave.errors).toEqual([{ code: "VALIDATION", reason: "wrong_currency", field: ["input", "price"] }]);

    const free = await run(SAVE, { input: service("Free check", 0) });
    expect(free.data!.catalogItemSave).toEqual({
      catalogItem: { id: expect.any(String), name: "Free check", unit: "visit", durationMinutes: 60, kind: "SERVICE", version: 1, archivedAt: null, basePrice: { amount: "0", currency: "USD" } },
      errors: [],
    });
    const lists = await run(LISTS);
    expect(lists.data!.priceLists.nodes[0].prices).toContainEqual({ item: { name: "Free check" }, amount: { amount: "0" }, minQuantity: "1" });
    expect((await run(ONBOARDING)).data!.onboarding.find((step: { key: string }) => step.key === "services").done).toBe(true);
  });

  it("change the price in the list Standard, refuse an old version, and are archived once", async () => {
    const saved = (await run(SAVE, { input: service("Drain cleaning", 14000) })).data!.catalogItemSave.catalogItem;
    const changed = await run(SAVE, { id: saved.id, version: saved.version, input: service("Drain cleaning", 15000) });
    expect(changed.data!.catalogItemSave.catalogItem).toMatchObject({ version: 2, basePrice: { amount: "15000" } });
    const late = await run(SAVE, { id: saved.id, version: saved.version, input: service("Drain", 1) });
    expect(late.data!.catalogItemSave).toMatchObject({ catalogItem: { version: 2, name: "Drain cleaning" }, errors: [{ code: "CONFLICT", reason: "version_old" }] });
    const archived = await run(ARCHIVE, { id: saved.id });
    expect(archived.data!.catalogItemArchive.catalogItem.archivedAt).not.toBeNull();
    const again = await run(ARCHIVE, { id: saved.id });
    expect(again.data!.catalogItemArchive.catalogItem.version).toBe(archived.data!.catalogItemArchive.catalogItem.version);
  });

  // #167: the form checks the limit too, so the field says so instead of GraphQL refusing the request.
  it("take at most a week", async () => {
    const long = await run(SAVE, { input: service("Long job", 100, { durationMinutes: SERVICE_DURATION_MAX_MINUTES + 1 }) });
    expect(long.data!.catalogItemSave.errors).toEqual([{ code: "VALIDATION", reason: "too_long", field: ["input", "durationMinutes"] }]);
    const week = await run(SAVE, { input: service("Week job", 100, { durationMinutes: SERVICE_DURATION_MAX_MINUTES }) });
    expect(week.data!.catalogItemSave.errors).toEqual([]);
  });

  // #167: an item of another kind, such as a product, is not turned into a service by saving it as one.
  it("refuse to save over an item that is not a service", async () => {
    const id = newId();
    // Only a service has a place; `place` defaults to the customer for code that predates it, so a product states none.
    await owner.catalogItem.create({ data: { id, tenantId: company.id, kind: "product", name: "Filter", unit: "each", place: null } });
    const saved = await run(SAVE, { id, input: service("Filter", 500) });
    expect(saved.data!.catalogItemSave).toEqual({ catalogItem: null, errors: [{ code: "NOT_FOUND", reason: null, field: ["id"] }] });
    expect((await owner.catalogItem.findUniqueOrThrow({ where: { id } })).kind).toBe("product");
  });

  // Issue #10: archived items are left out by the server, so a page of items in use is full.
  it("are listed in use, archived, or both", async () => {
    const LIST = "query($archived: Boolean) { catalogItems(search: \"Pager\", archived: $archived, first: 2) { nodes { name } pageInfo { hasNextPage } totalCount } }";
    const ids: string[] = [];
    for (const name of ["Pager A", "Pager B", "Pager C"]) ids.push((await run(SAVE, { input: service(name, 1000) })).data!.catalogItemSave.catalogItem.id);
    await run(ARCHIVE, { id: ids[0] });
    const inUse = (await run(LIST, { archived: false })).data!.catalogItems;
    expect(inUse).toEqual({ nodes: [{ name: "Pager B" }, { name: "Pager C" }], pageInfo: { hasNextPage: false }, totalCount: 2 });
    expect((await run(LIST, { archived: true })).data!.catalogItems).toMatchObject({ nodes: [{ name: "Pager A" }], totalCount: 1 });
    expect((await run(LIST, {})).data!.catalogItems).toMatchObject({ nodes: [{ name: "Pager A" }, { name: "Pager B" }], pageInfo: { hasNextPage: true }, totalCount: 3 });
  });

  it("can be read by every role but changed only with catalog.manage", async () => {
    const specialist = await createLogin(owner, "Sam Specialist");
    await addMember(owner, company.id, specialist, "specialist");
    const list = await run("{ catalogItems { nodes { name } totalCount } }", {}, specialist);
    expect(list.data!.catalogItems.totalCount).toBeGreaterThan(0);
    const refused = await run(SAVE, { input: service("Not mine", 100) }, specialist);
    expect(refused.errors?.[0].extensions?.code).toBe("FORBIDDEN");
  });
});

describe("tax", () => {
  it("is a new row from a new first day, replaces the rate of the same day, and is checked", async () => {
    const tomorrow = new Date(Date.parse(`${today()}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const high = await run(TAX, { rate: "1", validFrom: tomorrow });
    expect(high.data!.taxRateSave.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["rate"] }]);
    const later = await run(TAX, { rate: "0.08875", validFrom: tomorrow });
    expect(later.data!.taxRateSave.taxRate).toMatchObject({ rate: "0.08875", validFrom: tomorrow, version: 1 });
    const replaced = await run(TAX, { rate: "0.09", validFrom: tomorrow });
    expect(replaced.data!.taxRateSave.taxRate).toMatchObject({ id: later.data!.taxRateSave.taxRate.id, rate: "0.09", version: 2 });
    const rates = (await run(RATES)).data!.taxRates as { rate: string; validFrom: string }[];
    expect(rates.map((rate) => [rate.validFrom, rate.rate])).toEqual([
      [tomorrow, "0.09"],
      [today(), "0"],
    ]);
    // The rate of tomorrow is not valid today: pricing still uses 0%.
    const item = (await run(SAVE, { input: service("Tax check", 10000) })).data!.catalogItemSave.catalogItem;
    const priced = await run(PRICING, { input: { lines: [{ catalogItemId: item.id, quantity: "1" }] } });
    expect(priced.data!.pricing.tax.amount).toBe("0");
    expect((await run(ONBOARDING)).data!.onboarding.find((step: { key: string }) => step.key === "tax").done).toBe(true);
  });

  it("refuses a changed first day of another rate, and a day that does not exist", async () => {
    const day = (offset: number) => new Date(Date.parse(`${today()}T12:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
    const first = (await run(TAX, { rate: "0.05", validFrom: day(30) })).data!.taxRateSave.taxRate;
    await run(TAX, { rate: "0.06", validFrom: day(60) });
    const moved = await run(TAX, { id: first.id, rate: "0.05", validFrom: day(60) });
    expect(moved.errors).toBeUndefined();
    expect(moved.data!.taxRateSave.errors).toEqual([{ code: "VALIDATION", reason: "taken", field: ["validFrom"] }]);
    // Days that the calendar does not have, also a month 13 or 0 that a Date cannot hold at all: a field error each.
    for (const validFrom of ["2027-02-31", "2027-13-01", "2027-00-10"]) {
      const impossible = await run(TAX, { rate: "0.05", validFrom });
      expect(impossible.errors, validFrom).toBeUndefined();
      expect(impossible.data!.taxRateSave.errors, validFrom).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["validFrom"] }]);
    }
  });

  // Issue #132: until regions come, only rates of the country of the company are used, so others are refused.
  it("refuses a rate of another country", async () => {
    const other = await run(TAX_IN, { jurisdiction: "CA", rate: "0.05", validFrom: today() });
    expect(other.errors).toBeUndefined();
    expect(other.data!.taxRateSave).toEqual({ taxRate: null, errors: [{ code: "VALIDATION", reason: "invalid", field: ["jurisdiction"] }] });
    expect(((await run(RATES)).data!.taxRates as { jurisdiction: string }[]).every((rate) => rate.jurisdiction === "US")).toBe(true);
  });
});

describe("pricing", () => {
  // MVP-B6, done when 1: the hand-calculated examples through `pricing`.
  it.each(PRICING_EXAMPLES)("gives the hand-calculated totals: $name", async (example) => {
    await run(TAX, { rate: example.taxRate, validFrom: today() });
    const item = (await run(SAVE, { input: service(`Example ${example.name}`, 0) })).data!.catalogItemSave.catalogItem;
    const lines = example.lines.map((line) => ({
      catalogItemId: item.id,
      quantity: line.quantity,
      unitPrice: { amount: String(line.unitPrice), currency: "USD" },
      ...(line.discount ? { discount: { amount: String(line.discount), currency: "USD" } } : {}),
    }));
    const answer = await run(PRICING, { input: { lines } });
    expect(answer.errors).toBeUndefined();
    const pricing = answer.data!.pricing;
    expect(pricing.lines.map((line: { total: { amount: string } }) => Number(line.total.amount))).toEqual(example.lineTotals);
    expect([pricing.subtotal.amount, pricing.discount.amount, pricing.tax.amount, pricing.total.amount].map(Number)).toEqual([example.subtotal, example.discount, example.tax, example.total]);
  });

  // Issue #132: a new line cannot take an archived service.
  it("refuses an archived service", async () => {
    const item = (await run(SAVE, { input: service("Old check", 5000) })).data!.catalogItemSave.catalogItem;
    await run(ARCHIVE, { id: item.id });
    const answer = await run(PRICING, { input: { lines: [{ catalogItemId: item.id, quantity: "1" }] } });
    expect(answer.errors?.[0].extensions?.code).toBe("VALIDATION");
    // A price check has no order, so an id on its line makes no kept line (code review of #320).
    const withId = await run(PRICING, { input: { lines: [{ id: "01960000-0000-7000-8000-00000000dead", catalogItemId: item.id, quantity: "1" }] } });
    expect(withId.errors?.[0].extensions?.code).toBe("VALIDATION");
  });

  it("of a price list refuse a service twice from one quantity, a quantity of zero, and Standard without a service", async () => {
    const drain = (await run(SAVE, { input: service("List drain", 9000) })).data!.catalogItemSave.catalogItem.id;
    const price = (amount: number, minQuantity?: string) => ({ itemId: drain, amount: { amount: String(amount), currency: "USD" }, ...(minQuantity ? { minQuantity } : {}) });
    const input = (prices: unknown[]) => ({ name: `Spring ${Date.now()}`, currency: "USD", prices });
    const twice = await run(LIST_SAVE, { input: input([price(9000), price(8000, "1")]) });
    expect(twice.errors).toBeUndefined();
    expect(twice.data!.priceListSave.errors).toEqual([{ code: "VALIDATION", reason: "taken", field: ["input", "prices", "1"] }]);
    const wrong = await run(LIST_SAVE, { input: input([price(9000, "0")]) });
    expect(wrong.data!.priceListSave.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "prices", "0", "minQuantity"] }]);
    const standard = ((await run(LIST_IDS)).data!.priceLists.nodes as { id: string; name: string }[]).find((list) => list.name === "Standard")!;
    // Another service is on Standard too; a list of Standard without it is refused.
    await run(SAVE, { input: service("List other", 4000) });
    const short = await run(LIST_SAVE, { id: standard.id, input: { name: "Standard", currency: "USD", prices: [price(9000)] } });
    expect(short.data!.priceListSave.errors).toEqual([{ code: "VALIDATION", reason: "required", field: ["input", "prices"] }]);
  });

  it("copies the name and price of the service unless a person enters others, and refuses a discount above the price", async () => {
    await run(TAX, { rate: "0.08875", validFrom: today() });
    const item = (await run(SAVE, { input: service("Camera check", 8000) })).data!.catalogItemSave.catalogItem;
    const priced = await run(PRICING, { input: { lines: [{ catalogItemId: item.id, quantity: "1.5" }] } });
    expect(priced.data!.pricing.lines).toEqual([
      { description: "Camera check", quantity: "1.5", unitPrice: { amount: "8000" }, discount: null, taxRate: "0.08875", total: { amount: "12000" } },
    ]);
    const tooMuch = await run(PRICING, { input: { lines: [{ catalogItemId: item.id, quantity: "1", discount: { amount: "8001", currency: "USD" } }] } });
    expect(tooMuch.errors?.[0].extensions?.code).toBe("VALIDATION");
    const zero = await run(PRICING, { input: { lines: [{ catalogItemId: item.id, quantity: "0" }] } });
    expect(zero.errors?.[0].extensions?.code).toBe("VALIDATION");
  });
});

describe("the place of a service (PILOT-B3.2, #438)", () => {
  const PLACED = `mutation($id: ID, $input: CatalogItemInput!) { catalogItemSave(id: $id, input: $input) { catalogItem { id place } errors { code reason field } } }`;

  it("is the customer when none is given, and a later save without one keeps it", async () => {
    const atCustomer = await run(PLACED, { input: service("Leak check", 5000) });
    expect(atCustomer.data!.catalogItemSave).toEqual({ catalogItem: { id: expect.any(String), place: "CUSTOMER" }, errors: [] });

    const atShop = await run(PLACED, { input: service("Bench repair", 7000, { place: "LOCATION" }) });
    const id = atShop.data!.catalogItemSave.catalogItem.id;
    expect(atShop.data!.catalogItemSave.catalogItem.place).toBe("LOCATION");
    const renamed = await run(PLACED, { id, input: service("Bench repair at the shop", 7000) });
    expect(renamed.data!.catalogItemSave.catalogItem).toEqual({ id, place: "LOCATION" });
    const moved = await run(PLACED, { id, input: service("Bench repair at home", 7000, { place: "CUSTOMER" }) });
    expect(moved.data!.catalogItemSave.catalogItem).toEqual({ id, place: "CUSTOMER" });
  });
});
