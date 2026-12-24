import { addressSchema } from "@/modules/company/location-input";
import { addressLine, PROPOSAL_KIND, type ProposalCard } from "@/modules/conversations/proposal";
import { readSlots } from "@/modules/schedule";
import { holdAppointment } from "@/modules/schedule/commands";
import { RefusedError, type CommandScope } from "@/platform/commands";
import { isUuid } from "@/platform/ids";
import { withTenant } from "@/platform/tenancy";
import { APPOINTMENT, mustTransition } from "@/platform/transitions";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "@/platform/time/units";
import { dayInZone } from "@/platform/time/zones";
import { CHAT_HOLDS_PER_COMPANY, ONLINE_EARLIEST_HOURS, ONLINE_LATEST_DAYS } from "../rules";
import { localNow } from "./time";
import type { ToolScope } from "./tools";

// propose_booking (PILOT-B3.6): holds a time for the visitor and shows the card with the button. It never books: the
// button does, through bookOnline. The model has no tool that books.

/** A wrong call of the model; it reads the message and may try again. */
export class ProposalRefusal extends Error {}

const SERVICE = "service";
/** One minute after the start: the period in which free times are read for exactly one start. */
const ONE_START_MS = MINUTE_MS;

/** An amount in cents as the model reads it, such as "120.00 USD", as find_services gives it. */
const priceText = (amount: bigint, currency: string) => `${(Number(amount) / 100).toFixed(2)} ${currency}`;

/** The card and what the model reads of it. */
export interface Proposal {
  card: ProposalCard;
  result: Record<string, unknown>;
}

/**
 * The card of a booking: checks the services, the time and the address, finds the employee, and in a conversation holds
 * the time. A conversation holds one time: a newer card ends the hold of the older one. All chats of a company hold
 * at most CHAT_HOLDS_PER_COMPANY times; above that the card has no hold, and the confirmation checks the time again.
 * Cost: two reads of the services and the company, the reads of `slots` for one start, one count of the visits of that
 * day; in a conversation one transaction with a lock of the company's holds, the older hold and the new one.
 */
export async function proposeBooking(scope: ToolScope, args: Record<string, unknown>): Promise<Proposal> {
  const serviceIds = Array.isArray(args.serviceIds) ? [...new Set(args.serviceIds.map(String))] : [];
  if (serviceIds.length === 0 || !serviceIds.every(isUuid)) throw new ProposalRefusal("Give the ids of the services from find_services.");
  const startsAt = new Date(typeof args.startsAt === "string" ? args.startsAt : "");
  if (Number.isNaN(startsAt.getTime())) throw new ProposalRefusal("Give startsAt as find_times gave it.");
  if (startsAt.getTime() < scope.now.getTime() + ONLINE_EARLIEST_HOURS * HOUR_MS || startsAt.getTime() > scope.now.getTime() + ONLINE_LATEST_DAYS * DAY_MS) {
    throw new ProposalRefusal(`Times can be booked from ${ONLINE_EARLIEST_HOURS} hours to ${ONLINE_LATEST_DAYS} days from now. Use find_times.`);
  }

  const read = await withTenant(scope.tenantId, async (tx) => {
    const company = await tx.tenant.findUniqueOrThrow({ where: { id: scope.tenantId }, select: { currency: true, country: true } });
    const services = await tx.catalogItem.findMany({
      where: { id: { in: serviceIds }, kind: SERVICE, archivedAt: null },
      include: { prices: { where: { priceList: { isDefault: true } }, orderBy: { minQuantity: "asc" }, take: 1 } },
    });
    const location = await tx.location.findFirst({ where: { archivedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, timeZone: true } });
    return { company, services, location };
  });
  const { company, services, location } = read;
  if (services.length !== serviceIds.length) throw new ProposalRefusal("A service does not exist. Use the ids that find_services gave.");
  const onRequest = services.find((service) => (service.prices[0]?.amount ?? BigInt(0)) <= BigInt(0));
  if (onRequest) throw new ProposalRefusal(`${onRequest.name} has its price on request and cannot be booked in the chat. Save the request or call a person.`);
  if (!location) throw new ProposalRefusal("The company has no location. Call a person.");

  const atAddress = services.some((service) => service.place !== "location");
  let addressParts: Record<string, string | null> | null = null;
  if (atAddress) {
    const given = (args.address && typeof args.address === "object" ? args.address : {}) as Record<string, unknown>;
    const parsed = addressSchema.safeParse({ ...given, line2: given.line2 || null, country: typeof given.country === "string" && given.country ? given.country.toUpperCase() : company.country });
    if (!parsed.success) throw new ProposalRefusal("The visit is at the customer's address. Ask for street, city, state and postal code, and give them as address.");
    addressParts = { ...parsed.data, line2: parsed.data.line2 ?? null };
  }

  // Exactly this start, with the employees free then; the order of the ids is the order of the services.
  const slots = (await readSlots(scope.context, { search: { catalogItemIds: serviceIds, locationId: location.id, period: { from: startsAt, to: new Date(startsAt.getTime() + ONE_START_MS) } } })) as {
    startsAt: Date;
    endsAt: Date;
    employees: { id: string; fullName: string }[];
  }[];
  const slot = slots.find((candidate) => candidate.startsAt.getTime() === startsAt.getTime());
  if (!slot || slot.employees.length === 0) throw new ProposalRefusal("This time is not free. Use find_times for free times.");
  const employeeId = await leastBusy(scope.tenantId, slot.employees, startsAt, location.timeZone);

  const byId = new Map(services.map((service) => [service.id, service]));
  const ordered = serviceIds.map((id) => byId.get(id)!);
  const total = ordered.reduce((sum, service) => sum + (service.prices[0]?.amount ?? BigInt(0)), BigInt(0));
  const card: ProposalCard = {
    action: "book",
    state: "open",
    services: ordered.map((service) => service.name),
    catalogItemIds: serviceIds,
    startsAt: slot.startsAt.toISOString(),
    endsAt: slot.endsAt.toISOString(),
    timeZone: location.timeZone,
    address: addressParts ? addressLine(addressParts) : null,
    addressParts,
    price: { amount: String(total), currency: company.currency },
    kind: atAddress ? "ON_SITE" : "ON_PREMISES",
    locationId: location.id,
    employeeId,
    appointmentId: null,
    holdExpiresAt: null,
  };
  if (scope.conversationId) {
    const conversationId = scope.conversationId;
    Object.assign(card, await withTenant(scope.tenantId, (tx) => holdForChat(commandScopeOf(scope, tx), conversationId, card)));
  }
  const local = localNow(slot.startsAt, location.timeZone);
  return {
    card,
    result: {
      proposed: true,
      services: card.services,
      date: local.date,
      weekday: local.weekday,
      time: local.time,
      address: card.address,
      price: priceText(total, company.currency),
      held: card.appointmentId !== null,
      // The test chat shows the card without a hold: it books nothing.
      note: "The card with the button is shown after your answer. Only the button books.",
    },
  };
}

/** The scope of the commands of the run: the actor `ai`, with the reach that holding a time needs. */
function commandScopeOf(scope: ToolScope, tx: CommandScope["tx"]): CommandScope {
  return { tx, tenantId: scope.tenantId, actor: scope.context.actor, requestId: scope.context.requestId, now: scope.now, can: () => true };
}

/** The employee with the fewest visits on the day of the start, then by name (PILOT-B3). Cost: one count. */
async function leastBusy(tenantId: string, employees: { id: string; fullName: string }[], startsAt: Date, zone: string): Promise<string> {
  if (employees.length === 1) return employees[0].id;
  const day = dayInZone(startsAt, zone);
  const counts = await withTenant(tenantId, (tx) =>
    tx.appointmentAssignment.groupBy({
      by: ["employeeId"],
      where: { employeeId: { in: employees.map((employee) => employee.id) }, isBlocking: true, appointment: { startsAt: { gte: day.from, lt: day.to } } },
      _count: { _all: true },
    }),
  );
  const visits = new Map(counts.map((row) => [row.employeeId, row._count._all]));
  return [...employees].sort((a, b) => (visits.get(a.id) ?? 0) - (visits.get(b.id) ?? 0) || a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id))[0].id;
}

/**
 * Holds the time of a card for a conversation. Ends the hold and the card of an older proposal of the conversation,
 * then holds, unless the chats of the company hold CHAT_HOLDS_PER_COMPANY times. A time taken since it was read is the
 * model's to try again. Cost: one lock per company, one read and update per older card, a count, and the hold.
 */
async function holdForChat(scope: CommandScope, conversationId: string, card: ProposalCard): Promise<Pick<ProposalCard, "appointmentId" | "holdExpiresAt">> {
  const { tx, now } = scope;
  // One proposal of a company at a time counts the holds, so 5 is never passed by two at once.
  await tx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${`chat-holds:${scope.tenantId}`}, 0))`;
  const older = await tx.appointment.findMany({ where: { conversationId, status: "held", orderId: null }, select: { id: true } });
  for (const visit of older) await mustTransition(scope, { workflow: APPOINTMENT, id: visit.id }, "cancelled");
  const cards = await tx.message.findMany({ where: { conversationId, kind: PROPOSAL_KIND }, select: { id: true, data: true } });
  for (const message of cards) {
    const data = message.data as unknown as ProposalCard;
    if (data.state === "open") await tx.message.update({ where: { id: message.id }, data: { data: { ...data, state: "expired" } as object, updatedAt: now } });
  }
  const held = await tx.appointment.count({ where: { conversationId: { not: null }, orderId: null, status: "held", holdExpiresAt: { gt: now } } });
  if (held >= CHAT_HOLDS_PER_COMPANY) return { appointmentId: null, holdExpiresAt: null };
  const result = await holdAppointment.run(scope, {
    id: null,
    input: {
      kind: card.kind,
      startsAt: new Date(card.startsAt),
      endsAt: new Date(card.endsAt),
      locationId: card.locationId,
      employeeIds: [card.employeeId],
      heldAddress: card.addressParts as never,
      conversationId,
    },
    version: null,
  }).catch((error: unknown) => {
    // A time that another visit took meanwhile is refused by the database, as a refusal of the command.
    if (error instanceof RefusedError) return { ok: false as const, errors: error.errors };
    throw error;
  });
  if (!result.ok) throw new ProposalRefusal("This time is no longer free. Use find_times for free times.");
  const visit = await tx.appointment.findUniqueOrThrow({ where: { id: (result.value as { id: string }).id }, select: { id: true, holdExpiresAt: true } });
  return { appointmentId: visit.id, holdExpiresAt: visit.holdExpiresAt?.toISOString() ?? null };
}
