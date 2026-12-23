import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { addDays, dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";

// PILOT-B6, decided 2026-12-22: while no geocoder is set up, as on prod until the IAM action, no address has a position.
// Travel is then not checked: it refuses nothing, takes no time, and the calendar says the travel is not checked.

vi.mock("@/platform/geocoder", async (original) => ({ ...(await original<typeof import("@/platform/geocoder")>()), geocoderSetUp: async () => false }));

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ZONE = "America/Chicago";
const EVERY_DAY = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, [{ from: "00:00", to: "24:00" }]]));
const MINUTE_MS = 60_000;

const VISIT = "id startsAt endsAt travelMinutesAfter travelChecked conflicts";
const HOLD = `mutation($input: AppointmentInput!) { appointmentHold(input: $input) { appointment { ${VISIT} } errors { code reason details } } }`;
const ONE = `query($id: ID!) { appointment(id: $id) { ${VISIT} } }`;
const CUSTOMER_SAVE = "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id addresses { id } } errors { code } } }";

let founder: TestLogin;
let company: { id: string; slug: string };
let locationId: string;
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Una Unchecked");
  company = await createStaffCompany(owner, founder);
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  await owner.location.update({ where: { id: locationId }, data: { businessHours: { weekly: EVERY_DAY, exceptions: [] } } });
});

async function address() {
  const line1 = `${newId().slice(-4)} Main St`;
  const answer = await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: `Cy ${newId().slice(-6)}`, addresses: [{ address: { line1, city: "Chicago", region: "IL", postalCode: "60606", country: "US" } }] } });
  expect(answer.data!.customerSave.errors).toEqual([]);
  return answer.data!.customerSave.customer.addresses[0].id as string;
}

const local = (days: number, time: string) => zonedToUtcOrThrow(addDays(dateInZone(new Date(), ZONE), days), time, ZONE);

async function hold(employeeId: string, addressId: string, startsAt: Date) {
  const answer = await run(HOLD, { input: { kind: "ON_SITE", addressId, locationId, employeeIds: [employeeId], startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + 60 * MINUTE_MS).toISOString() } });
  return answer.data!.appointmentHold as { appointment: { id: string } | null; errors: unknown[] };
}

describe("travel without a geocoder", () => {
  it("refuses nothing between two addresses without a position, and the calendar says it is not checked", async () => {
    const worker = newId();
    await owner.employee.create({ data: { id: worker, tenantId: company.id, fullName: "Eli Unchecked" } });
    const first = await hold(worker, await address(), local(3, "09:00"));
    expect(first.errors).toEqual([]);
    // With a geocoder this needs 30 minutes of travel and is refused with travel_time.
    const second = await hold(worker, await address(), local(3, "10:00"));
    expect(second.errors).toEqual([]);
    const [row] = await owner.$queryRaw<{ upper: Date }[]>`select upper(period) as upper from appointment_assignment where appointment_id = ${first.appointment!.id}::uuid`;
    expect(row.upper).toEqual(local(3, "10:00"));
    for (const id of [first.appointment!.id, second.appointment!.id]) {
      expect((await run(ONE, { id })).data!.appointment).toMatchObject({ travelMinutesAfter: null, travelChecked: false, conflicts: [] });
    }
    // A visit alone on its day has no travel to check.
    const alone = await hold(worker, await address(), local(5, "09:00"));
    expect((await run(ONE, { id: alone.appointment!.id })).data!.appointment).toMatchObject({ travelChecked: true });
  });
});

describe("free times without a geocoder (#707)", () => {
  it("are the same as without travel, with no travel shown", async () => {
    const worker = newId();
    await owner.employee.create({ data: { id: worker, tenantId: company.id, fullName: `Vi ${worker.slice(-6)}` } });
    expect((await hold(worker, await address(), local(6, "09:00"))).errors).toEqual([]);
    const other = await address();
    const answer = await run("query($search: SlotSearch!) { slots(search: $search) { startsAt travelMinutes } }", {
      search: { catalogItemIds: [], locationId, addressId: other, employeeId: worker, durationMinutes: 60, period: { from: local(6, "08:00").toISOString(), to: local(6, "10:30").toISOString() } },
    });
    expect(answer.errors).toBeUndefined();
    expect(answer.data!.slots).toEqual([
      { startsAt: local(6, "08:00").toISOString(), travelMinutes: null },
      { startsAt: local(6, "10:00").toISOString(), travelMinutes: null },
      { startsAt: local(6, "10:15").toISOString(), travelMinutes: null },
    ]);
  });
});
