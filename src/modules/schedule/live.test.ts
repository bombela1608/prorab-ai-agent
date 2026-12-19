import { parse, subscribe } from "graphql";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import type { GraphQLContext } from "@/platform/graphql/context";
import { staffSchema } from "@/platform/graphql/staff/schema";
import { newId } from "@/platform/ids";
import { liveUpdates } from "@/platform/live";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { addMember, contextOf, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { announceVisit, VISIT_EVENT_TYPES } from "./live";

// MVP-B7, part live changes: a change of a visit reaches the listeners of scheduleChanged of its company, after its
// event is delivered, through the LiveUpdates adapter of the test run (PostgreSQL LISTEN and NOTIFY). The test gives
// the events of its own company to the handler, as the worker does, and leaves the events of other tests alone.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ZONE = "America/Chicago";
const DAY_MS = 86_400_000;
/** How long a message may take through events and NOTIFY in a test. */
const ARRIVAL_MS = 5_000;
const ALL_DAY = [{ from: "00:00", to: "24:00" }];

const HOLD = "mutation($input: AppointmentInput!) { appointmentHold(input: $input) { appointment { id } errors { code } } }";

let founder: TestLogin;
let specialist: TestLogin;
let company: { id: string; slug: string };
let locationId: string;
let ownEmployee: string;

afterAll(async () => {
  await owner.$disconnect();
  await liveUpdates().close();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Liv Live");
  specialist = await createLogin(owner, "Sid Special");
  company = await createStaffCompany(owner, founder);
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  const weekly = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, ALL_DAY]));
  await owner.location.update({ where: { id: locationId }, data: { businessHours: { weekly, exceptions: [] } } });
  ownEmployee = (await addMember(owner, company.id, specialist, "specialist")).employeeId;
});

async function listen(login: TestLogin) {
  const contextValue: GraphQLContext = {
    requestId: newId(),
    request: new Request("http://test/"),
    session: await contextOf(company.id, login),
    companyId: company.id,
    idempotencyKey: null,
  };
  const stream = (await subscribe({ schema: staffSchema, document: parse("subscription { scheduleChanged { id status } }"), contextValue })) as AsyncGenerator<{
    data?: { scheduleChanged: { id: string; status: string } };
  }>;
  // Listening starts with the first read; give the LISTEN connection a moment.
  const first = stream.next();
  await new Promise((resolve) => setTimeout(resolve, 300));
  return { stream, first };
}

async function holdFor(employeeId: string, days: number) {
  const startsAt = zonedToUtcOrThrow(dateInZone(new Date(Date.now() + days * DAY_MS), ZONE), "10:00", ZONE).toISOString();
  const answer = await staff(company.slug, founder.cookie, HOLD, {
    input: { kind: "ON_PREMISES", startsAt, endsAt: new Date(Date.parse(startsAt) + 3_600_000).toISOString(), locationId, employeeIds: [employeeId] },
  });
  expect(answer.data!.appointmentHold.errors).toEqual([]);
  return answer.data!.appointmentHold.appointment.id as string;
}

const handled = new Set<string>();

/** Gives the new visit events of this company to the handler, until the message arrived or the time is up. */
async function deliverUntil<T>(arrival: Promise<T>): Promise<T | "late"> {
  const late = new Promise<"late">((resolve) => setTimeout(() => resolve("late"), ARRIVAL_MS));
  let done = false;
  const result = Promise.race([arrival, late]).finally(() => (done = true));
  while (!done) {
    const events = await owner.outboxEvent.findMany({ where: { tenantId: company.id, eventType: { in: [...VISIT_EVENT_TYPES] } }, orderBy: { createdAt: "asc" } });
    for (const event of events.filter((entry) => !handled.has(entry.id))) {
      handled.add(event.id);
      await announceVisit({
        id: event.id,
        type: event.eventType,
        tenantId: event.tenantId,
        occurredAt: event.createdAt,
        entity: { type: event.entityType, id: event.entityId },
        data: {},
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return result;
}

describe("scheduleChanged", () => {
  it("tells the office about a new visit, after its event is delivered", async () => {
    const { stream, first } = await listen(founder);
    const employeeId = newId();
    await owner.employee.create({ data: { id: employeeId, tenantId: company.id, fullName: "Ella Event" } });
    const visitId = await holdFor(employeeId, 3);
    const message = await deliverUntil(first);
    expect(message).not.toBe("late");
    expect((message as { value?: { data?: unknown } }).value?.data).toEqual({ scheduleChanged: { id: visitId, status: "HELD" } });
    await stream.return(undefined);
  });

  it("gives a specialist only the visits of their own employee", async () => {
    const { stream, first } = await listen(specialist);
    const other = newId();
    await owner.employee.create({ data: { id: other, tenantId: company.id, fullName: "Otto Other" } });
    await holdFor(other, 4);
    const own = await holdFor(ownEmployee, 5);
    const message = await deliverUntil(first);
    expect((message as { value?: { data?: { scheduleChanged: { id: string } } } }).value?.data?.scheduleChanged.id).toBe(own);
    await stream.return(undefined);
  });
});
