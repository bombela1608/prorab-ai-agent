import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { withTenant } from "@/platform/tenancy";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { onlineLocation } from "./areas";
import { mondayOf } from "./availability";

// PILOT-B6.5, service areas (#448), through the staff endpoint. Done when 1 for areas: on prepared days, an online
// booking for a postal code goes to the location that lists it, and the free times are those of that location.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ZONE = "America/Chicago";
const DAY_MS = 86_400_000;
const WORKDAYS = (hours: { from: string; to: string }[]) => ({ mon: hours, tue: hours, wed: hours, thu: hours, fri: hours, sat: [], sun: [] });

const AREA = "id version name postalCodes travelFee { amount currency } location { id name }";
const AREA_SAVE = `mutation($id: ID, $name: String!, $locationId: ID!, $postalCodes: [String!]!, $travelFee: MoneyInput, $version: Int) {
  serviceAreaSave(id: $id, name: $name, locationId: $locationId, postalCodes: $postalCodes, travelFee: $travelFee, version: $version) {
    serviceArea { ${AREA} } errors { code reason field details } } }`;
const AREAS = `query { serviceAreas { ${AREA} } }`;
const SLOTS = "query($search: SlotSearch!) { slots(search: $search) { startsAt employees { fullName } } }";
const SERVICE = "mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } errors { code } } }";

type Area = { id: string; version: number; name: string; postalCodes: string[]; travelFee: { amount: string; currency: string }; location: { id: string; name: string } };
type Saved = { serviceArea: Area | null; errors: { code: string; reason: string | null; field: string[] | null; details: Record<string, unknown> | null }[] };

let founder: TestLogin;
let company: { id: string; slug: string };
let main: string;
let north: string;
let serviceId: string;
let monday: string;
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);

async function save(variables: Record<string, unknown>): Promise<Saved> {
  const answer = await run(AREA_SAVE, variables);
  expect(answer.errors).toBeUndefined();
  return answer.data!.serviceAreaSave as Saved;
}

const where = (postalCode: string | null) => withTenant(company.id, (tx) => onlineLocation(tx, postalCode));

/** The free starts of a day at a location, in local time, such as "09:00 09:15 ...". */
async function starts(locationId: string, date: string): Promise<string> {
  const from = zonedToUtcOrThrow(date, "00:00", ZONE);
  const answer = await run(SLOTS, { search: { catalogItemIds: [serviceId], locationId, period: { from: from.toISOString(), to: new Date(from.getTime() + DAY_MS).toISOString() } } });
  expect(answer.errors).toBeUndefined();
  const local = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
  return (answer.data!.slots as { startsAt: string }[]).map((slot) => local.format(new Date(slot.startsAt))).join(" ");
}

/** Where an online booking for the postal code goes on a day, and its free starts there. */
async function booking(postalCode: string | null, date: string): Promise<string> {
  const found = await where(postalCode);
  if (found.locationId === null) return "outside";
  return `${found.locationId === main ? "Main" : "North"} by ${found.by}: ${await starts(found.locationId, date)}`;
}

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Ari Areas");
  company = await createStaffCompany(owner, founder);
  main = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  await owner.tenant.update({ where: { id: company.id }, data: { timeZone: ZONE } });
  await owner.location.update({ where: { id: main }, data: { name: "Main", timeZone: ZONE, businessHours: { weekly: WORKDAYS([{ from: "09:00", to: "10:00" }]), exceptions: [] } } });
  north = newId();
  await owner.location.create({
    data: { id: north, tenantId: company.id, name: "North", timeZone: ZONE, businessHours: { weekly: WORKDAYS([{ from: "14:00", to: "15:00" }]), exceptions: [] }, createdAt: new Date(Date.now() + 1_000) },
  });
  await owner.employee.create({ data: { id: newId(), tenantId: company.id, fullName: "Ana" } });
  const service = await run(SERVICE, { input: { kind: "SERVICE", name: "Visit", unit: "visit", durationMinutes: 30, price: { amount: "5000", currency: "USD" } } });
  serviceId = service.data!.catalogItemSave.catalogItem.id;
  monday = new Date(Date.parse(`${mondayOf(dateInZone(new Date(), ZONE))}T12:00:00Z`) + 7 * DAY_MS).toISOString().slice(0, 10);
});

describe("service areas", () => {
  // Done when 1 for areas. Main serves 09:00-10:00, North 14:00-15:00; a visit takes 30 minutes.
  it("send an online booking to the location that lists the postal code, on prepared days", async () => {
    const tuesday = new Date(Date.parse(`${monday}T12:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
    // No location lists postal codes: every booking goes to the oldest location.
    expect(await booking("98101", monday)).toBe("Main by oldest: 09:00 09:15 09:30");
    expect(await booking(null, monday)).toBe("Main by oldest: 09:00 09:15 09:30");

    const northArea = await save({ name: "Downtown", locationId: north, postalCodes: [" 98101 ", "98102", "98101"] });
    expect(northArea.errors).toEqual([]);
    expect(northArea.serviceArea).toMatchObject({ name: "Downtown", postalCodes: ["98101", "98102"], travelFee: { amount: "0", currency: "USD" }, location: { id: north } });
    expect((await save({ name: "Home", locationId: main, postalCodes: ["98103"] })).errors).toEqual([]);

    expect(await booking("98101", monday)).toBe("North by area: 14:00 14:15 14:30");
    expect(await booking("98102-4410", tuesday)).toBe("North by area: 14:00 14:15 14:30");
    expect(await booking("98103", tuesday)).toBe("Main by area: 09:00 09:15 09:30");
    // Outside of all lists, and without a postal code, there is no online booking.
    expect(await booking("99999", monday)).toBe("outside");
    expect(await booking(null, monday)).toBe("outside");

    // An archived location serves no more; its codes are free for another one.
    await owner.location.update({ where: { id: north }, data: { archivedAt: new Date() } });
    try {
      expect(await booking("98101", monday)).toBe("outside");
      expect((await save({ name: "Home", id: (await areaNamed("Home")).id, locationId: main, postalCodes: ["98103", "98101"] })).errors).toEqual([]);
      expect(await booking("98101", monday)).toBe("Main by area: 09:00 09:15 09:30");
      expect((await save({ name: "Old", locationId: north, postalCodes: ["98109"] })).errors).toMatchObject([{ code: "VALIDATION", field: ["locationId"] }]);
    } finally {
      await owner.location.update({ where: { id: north }, data: { archivedAt: null } });
    }
    const home = await areaNamed("Home");
    expect((await save({ id: home.id, name: "Home", locationId: main, postalCodes: ["98103"], version: home.version })).errors).toEqual([]);
  });

  it("are listed by location and name, and changed with their version", async () => {
    const list = (await run(AREAS)).data!.serviceAreas as Area[];
    expect(list.map((area) => `${area.location.name} ${area.name}`)).toEqual(["Main Home", "North Downtown"]);
    const area = list[1];
    const changed = await save({ id: area.id, name: "Center", locationId: north, postalCodes: ["98101", "98104"], version: area.version });
    expect(changed.errors).toEqual([]);
    expect(changed.serviceArea).toMatchObject({ name: "Center", postalCodes: ["98101", "98104"], version: area.version + 1 });
    const stale = await save({ id: area.id, name: "Downtown", locationId: north, postalCodes: ["98101"], version: area.version });
    expect(stale.errors).toMatchObject([{ code: "CONFLICT", reason: "version_old" }]);
    expect(stale.serviceArea).toMatchObject({ name: "Center" });
  });

  it("refuse a travel fee, a code of another location, a second name and empty codes", async () => {
    const fee = await save({ name: "Far", locationId: north, postalCodes: ["98190"], travelFee: { amount: "1500", currency: "USD" } });
    expect(fee).toMatchObject({ serviceArea: null, errors: [{ code: "VALIDATION", reason: "not_supported", field: ["travelFee"] }] });
    expect((await save({ name: "Free", locationId: north, postalCodes: ["98191"], travelFee: { amount: "0", currency: "USD" } })).errors).toEqual([]);

    const taken = await save({ name: "Grab", locationId: main, postalCodes: ["98104", "98105", "98101"] });
    expect(taken).toMatchObject({ serviceArea: null, errors: [{ code: "VALIDATION", reason: "postal_code_taken", field: ["postalCodes"], details: { postalCodes: ["98101", "98104"] } }] });
    // Two areas of one location may list the same code.
    expect((await save({ name: "Overlap", locationId: north, postalCodes: ["98101"] })).errors).toEqual([]);

    expect((await save({ name: "center", locationId: north, postalCodes: [] })).errors).toMatchObject([{ code: "VALIDATION", reason: "taken", field: ["name"] }]);
    expect((await save({ name: "Blank", locationId: north, postalCodes: ["98106", "  "] })).errors).toMatchObject([{ code: "VALIDATION", reason: "required", field: ["postalCodes"] }]);
    expect((await save({ name: "Nowhere", locationId: newId(), postalCodes: [] })).errors).toMatchObject([{ code: "VALIDATION", field: ["locationId"] }]);
  });

  it("let only one of two locations take a code at the same time", async () => {
    const codes = Array.from({ length: 10 }, (_, index) => `9815${index}`);
    const answers = await Promise.all(
      codes.flatMap((code) => [save({ name: `Race ${code}`, locationId: main, postalCodes: [code] }), save({ name: `Race ${code}`, locationId: north, postalCodes: [code] })]),
    );
    expect(answers.filter((answer) => answer.errors.length === 0)).toHaveLength(codes.length);
    expect(answers.filter((answer) => answer.errors[0]?.reason === "postal_code_taken")).toHaveLength(codes.length);
  });

  it("let only one of two saves with the same version change an area at the same time", async () => {
    const first = (await save({ name: "Twice", locationId: north, postalCodes: ["98170"] })).serviceArea!;
    const answers = await Promise.all(
      Array.from({ length: 6 }, (_, index) => save({ id: first.id, name: "Twice", locationId: north, postalCodes: [`9817${index + 1}`], version: first.version })),
    );
    expect(answers.filter((answer) => answer.errors.length === 0)).toHaveLength(1);
    expect(answers.filter((answer) => answer.errors[0]?.reason === "version_old")).toHaveLength(5);
    expect((await areaNamed("Twice")).version).toBe(first.version + 1);
  });
});

async function areaNamed(name: string) {
  return ((await run(AREAS)).data!.serviceAreas as Area[]).find((area) => area.name === name)!;
}
