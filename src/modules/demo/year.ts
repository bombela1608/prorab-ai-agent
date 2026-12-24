import { saveCustomer, contactLead, disqualifyLead, loseLead, qualifyLead, saveLead } from "@/modules/crm/commands";
import { acceptConversation, markConversationSpam, resolveConversation, sendMessage } from "@/modules/conversations/commands";
import { receiveVisitorMessage } from "@/modules/conversations/visitor";
import { issueInvoice, recordOfflinePayment } from "@/modules/finance/commands";
import { cancelOrder, confirmOrder, createOrder, customerCancelOrder, declineOrder } from "@/modules/orders/commands";
import { saveQuote, submitQuote, withdrawQuote } from "@/modules/quotes/commands";
import { acceptQuoteByLink, declineQuoteByLink, viewQuote } from "@/modules/quotes/portal";
import { customerAbsentAppointment, finishAppointment, holdAppointment, saveTimeOff, startAppointment } from "@/modules/schedule/commands";
import { TRAVEL_MIN_MINUTES, TRAVEL_SPEED_KMH, TRAVEL_UNKNOWN_MINUTES, travelMinutes, type Place } from "@/modules/schedule/travel";
import { addressLine, DEMO_CENTRE } from "@/platform/geocoder";
import { NOWHERE, SIMULATED_RADIUS_KM, simulatedPosition } from "@/platform/geocoder/simulated";
import { completeTask, saveTask } from "@/modules/tasks/commands";
import { newId } from "@/platform/ids";
import { addDays, dateInZone } from "@/platform/time/zones";
import { MINUTE_MS } from "@/platform/time/units";
import { CUSTOMERS, customerOfYear, DEMO_LOGINS, DEMO_PAST_DAYS, FIELD_WORKERS, MORE_CUSTOMERS, prospectOfYear, SECOND_LOCATION, SERVICES, THIRD_LOCATION, type Service, type Worker } from "./data";
import type { Actor, DemoRun } from "./runner";
import type { Made, Step } from "./script";

// The year of the demo company (PILOT-B11, #599): hundreds of orders, quotes, leads, conversations, tasks and time off
// over the 12 months before the build, and visits for the next 2 weeks, so every list and every block of the dashboard
// has data. The choices come from a generator with a fixed seed, and dates count from the day of the build, so each copy
// has the same shape and is fresh.

/** The seed of the generator: the same seed gives the same year in every copy. */
const SEED = 20_261_222;

const MINUTES_PER_HOUR = 60;

/**
 * The starts of visits that a day tries first, three hours apart, so most visits of the year leave the next one free.
 * When they are taken, a busy day of the calendar tries each quarter hour from the first to the last.
 */
const SLOTS = ["08:00", "11:00", "14:00"] as const;
/** Visits start on the quarter hour, from DAY_FROM, and end by DAY_TO: inside the opening hours of every location. */
const SLOT_STEP_MINUTES = 15;
const DAY_FROM = "08:00";
const DAY_TO = "17:00";

/**
 * The longest travel between two visits of the demo: across the circle of its simulated positions, at the speed of
 * travel of the schedule. The way to an address without a position is shorter (TRAVEL_UNKNOWN_MINUTES). It is kept
 * between two visits of one employee on one day when the plan does not know where one of them is, as for the visits of
 * the tour, so booking never refuses them with `travel_time` (PILOT-B6).
 */
export const DEMO_TRAVEL_MINUTES = Math.max(TRAVEL_MIN_MINUTES, TRAVEL_UNKNOWN_MINUTES, Math.ceil(((2 * SIMULATED_RADIUS_KM) / TRAVEL_SPEED_KMH) * MINUTES_PER_HOUR));
const minuteOf = (time: string) => Number(time.slice(0, 2)) * MINUTES_PER_HOUR + Number(time.slice(3, 5));

/**
 * The times that employees are booked, as `worker|day` with the minutes of the day from and to of each visit, and its
 * place when the plan knows it.
 */
export type Booked = Map<string, { from: number; to: number; place?: Place }[]>;

/**
 * The travel between two visits as the schedule counts it, from the positions that the simulated geocoder of the demo
 * gives their addresses; DEMO_TRAVEL_MINUTES when the plan does not know where one of them is.
 */
export function demoTravel(from: Place | undefined, to: Place | undefined): number {
  return from && to ? (travelMinutes(from, to) ?? DEMO_TRAVEL_MINUTES) : DEMO_TRAVEL_MINUTES;
}

/** True if a visit from `start`, `minutes` long, leaves room to travel from and to every visit of the employee that day. */
export function hasRoom(booked: Booked, worker: Worker, day: number, start: string, minutes: number, place?: Place): boolean {
  const from = minuteOf(start);
  const to = from + minutes;
  return (booked.get(`${worker}|${day}`) ?? []).every((visit) => visit.to + demoTravel(visit.place, place) <= from || to + demoTravel(place, visit.place) <= visit.from);
}

/** Books the time of a visit of an employee. */
export function book(booked: Booked, worker: Worker, day: number, start: string, minutes: number, place?: Place): void {
  const key = `${worker}|${day}`;
  booked.set(key, [...(booked.get(key) ?? []), { from: minuteOf(start), to: minuteOf(start) + minutes, place }]);
}

/** The time of a minute of the day, such as "09:15". */
const timeOf = (minute: number) => `${String(Math.floor(minute / MINUTES_PER_HOUR)).padStart(2, "0")}:${String(minute % MINUTES_PER_HOUR).padStart(2, "0")}`;

/** The starts that a day tries for a visit of `minutes`: SLOTS first, then every quarter hour that ends by DAY_TO. */
function startsFor(minutes: number): string[] {
  const grid: string[] = [];
  for (let minute = minuteOf(DAY_FROM); minute + minutes <= minuteOf(DAY_TO); minute += SLOT_STEP_MINUTES) grid.push(timeOf(minute));
  return [...new Set([...SLOTS.filter((start) => minuteOf(start) + minutes <= minuteOf(DAY_TO)), ...grid])];
}

/** The address of a customer of the demo: the first, or the rental of a customer of the year that has one. */
function demoAddress(customer: number, which: number) {
  if (customer < CUSTOMERS.length) return CUSTOMERS[customer].address;
  const known = customerOfYear(customer);
  return which > 0 && known.second.address ? known.second.address : known.address;
}

/** Where a visit to an address of a customer is, with the position that the demo copy gives that address. */
function placeOfCustomer(customer: number, which: number): Place {
  const line = addressLine(demoAddress(customer, which));
  return { key: `customer:${customer}:${which}`, position: NOWHERE.test(line) ? null : simulatedPosition(line, DEMO_CENTRE) };
}

/** The services of the orders of the year, alone or in pairs, each pair at most 2.5 hours. */
const ORDER_SERVICES: Service[][] = [["drain"], ["heater"], ["ac"], ["furnace"], ["faucet"], ["leak"], ["drain", "camera"], ["ac", "leak"], ["faucet", "leak"]];

/** Days after the visit before the customer pays, at most. */
const PAY_WITHIN_DAYS = 10;

/** Quotes of the year are valid this long, so the old ones expire during the build. */
const QUOTE_VALID_DAYS = 14;

/** The visits of today besides those of the script: one per field worker who is not away, as far as slots are free. */
const TODAY_VISITS_PER_WORKER = 1;

/**
 * Visits that each field worker gets on top, per day of the full calendar: the days from FULL_FROM_DAY to the end of
 * next week, so the week and day views of the calendar are busy, with three visits or more a day for each. A day takes
 * fewer when its times are full.
 */
const FULL_DAY_VISITS = 4;
/** Customers that a visit of the full calendar chooses from: the one nearest to the other visits of that day goes. */
const NEARBY_CHOICES = 8;
/**
 * The first day of the full calendar. Its orders are made after SO-512 of the tour (made 3 days ago), so their
 * numbers come after it and the tour keeps its number.
 */
const FULL_FROM_DAY = -2;
/** The last day of the full calendar: the end of the two weeks that the visits of the year reach. */
const FULL_TO_DAY = 13;

/** Payments received today, and leads that came today. */
const PAID_TODAY = 2;
const LEADS_TODAY = 2;
// The orders of the year come before SO-512 of the tour, so they stay well below 512 on any day of the build (about 470).
const SECOND_ORDER_CHANCE = 0.05;
const SUNDAY_ORDER_CHANCE = 0.25;

/** Time off of the year, in days from today, both days included. Marco is away today, so the team block shows it. */
const TIME_OFF: { worker: Worker; kind: "vacation" | "sick"; from: number; to: number }[] = [
  { worker: "sam", kind: "vacation", from: -200, to: -193 },
  { worker: "priya", kind: "sick", from: -120, to: -119 },
  { worker: "nina", kind: "vacation", from: -60, to: -56 },
  { worker: "marco", kind: "vacation", from: -1, to: 2 },
  { worker: "omar", kind: "vacation", from: 9, to: 11 },
  // More time off of the next weeks, so the team pages and the calendar show who is away (PILOT-B11).
  { worker: "luis", kind: "sick", from: -50, to: -49 },
  { worker: "grace", kind: "vacation", from: 3, to: 4 },
  { worker: "tom", kind: "vacation", from: 5, to: 7 },
  { worker: "nina", kind: "vacation", from: 12, to: 13 },
  { worker: "priya", kind: "vacation", from: 20, to: 24 },
];

const QUESTIONS: [string, string][] = [
  ["Do you clean gutters?", "Sorry, we do not. We work on plumbing, heating and cooling."],
  ["How soon can you come for a clogged drain?", "Usually the same or the next day. Shall we book a time?"],
  ["Do you give a warranty?", "Yes: 90 days on our work and 1 year on the parts we install."],
  ["What does an AC tune-up cost?", "An AC tune-up costs $149."],
  ["Can you come on Saturday?", "Yes, we work every day from 7:00 to 19:00."],
  ["My water heater makes a noise.", "That is often sediment. A technician can check it; when suits you?"],
  ["Do you work in Glendale?", "Yes, our Pasadena team covers Glendale."],
  ["Can I pay by check?", "Yes, by cash, check or bank transfer."],
];

/** What the script gives the year. */
export interface YearKit {
  run: DemoRun;
  timeZone: string;
  now: Date;
  at(day: number, time: string, plusMinutes?: number): Date;
  recent(minutesAgo: number): Date;
  dayOf(day: number): string;
  made: Made;
  money(cents: number | bigint): { amount: bigint; currency: string };
  invoiceOf(orderId: string): Promise<string>;
  invoiceTotal(invoiceId: string): Promise<bigint>;
  sourceId(name: string): Promise<string>;
  /** Times of employees that the script takes already. */
  busy: Booked;
}

/** Mulberry32: small, fast and the same on every machine. */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)],
    chance: (probability: number) => next() < probability,
  };
}

const ANNA: Actor = { member: DEMO_LOGINS.owner.id };
const BEN: Actor = { member: DEMO_LOGINS.operations.id };
const DINA: Actor = { member: DEMO_LOGINS.specialist.id };
const LINE_ONE = "1";
const METHODS = ["CASH", "CHECK", "BANK"] as const;
/** The first customer of the year that the year makes; the first 40 come from the script. */
const FIRST_OF_YEAR = CUSTOMERS.length;
/** The day on which customer `index` of the year comes, spread over the year; the last one comes today. */
const comesOn = (index: number) => (index === FIRST_OF_YEAR + MORE_CUSTOMERS - 1 ? 0 : -DEMO_PAST_DAYS + 10 + Math.floor(((index - FIRST_OF_YEAR) * (DEMO_PAST_DAYS - 15)) / MORE_CUSTOMERS));

type Path = "paid" | "unpaid" | "partial" | "cancelled" | "no_show" | "declined" | "request_cancelled" | "customer_cancelled";

export function yearSteps(kit: YearKit): Step[] {
  const { run, at, made } = kit;
  const random = generator(SEED);
  const steps: Step[] = [];
  const step = (time: Date, body: () => Promise<void>, extra: Omit<Step, "at" | "run"> = {}) => steps.push({ at: time, run: body, ...extra });
  const today = dateInZone(kit.now, kit.timeZone);
  const lastPastDay = -1;
  /** A moment of today before the build, `minutes` apart: right after midnight when the build runs just after it. */
  const todayTime = (minutes: number) => new Date(Math.min(kit.now.getTime(), Math.max(at(0, "00:01").getTime(), kit.now.getTime() - minutes * MINUTE_MS)));
  let paidToday = 0;

  // -------------------------------------------------------------------------------------------------------------------
  // Customers of the year: one or two addresses and contacts.

  /** Addresses of each customer of the year, by index; the first 40 have the one of the script. */
  const addresses: Record<number, string[]> = {};
  const addressesOf = (index: number) => addresses[index] ?? [made.customers[index].addressId];
  const cityOf = (index: number) => (index < FIRST_OF_YEAR ? CUSTOMERS[index].address.city : customerOfYear(index).address.city);
  const locationOf = (index: number) =>
    SECOND_LOCATION.cities.includes(cityOf(index)) ? made.secondLocationId : THIRD_LOCATION.cities.includes(cityOf(index)) ? made.thirdLocationId : made.locationId;
  for (let index = FIRST_OF_YEAR; index < FIRST_OF_YEAR + MORE_CUSTOMERS; index++) {
    const customer = customerOfYear(index);
    const day = comesOn(index);
    const time = day === 0 ? kit.recent(25) : at(day, "10:00", index % 60);
    step(time, async () => {
      const contacts = [
        { kind: "PHONE" as const, value: customer.phone, name: customer.contactName },
        { kind: "EMAIL" as const, value: customer.email, name: customer.contactName },
        ...(customer.second.phone ? [{ kind: "PHONE" as const, value: customer.second.phone, name: customer.second.contactName }] : []),
      ];
      const places = [{ label: customer.kind === "COMPANY" ? "Shop" : "Home", address: customer.address }, ...(customer.second.address ? [{ label: "Rental", address: customer.second.address }] : [])];
      const { id } = await run.run(ANNA, saveCustomer, { input: { kind: customer.kind, displayName: customer.name, contacts, addresses: places } });
      const rows = await run.read((tx) => tx.customerAddress.findMany({ where: { customerId: id }, select: { id: true, label: true } }));
      made.customers[index] = { id, addressId: rows.find((row) => row.label !== "Rental")!.id };
      addresses[index] = [made.customers[index].addressId, ...rows.filter((row) => row.label === "Rental").map((row) => row.id)];
    });
  }
  /** A customer that exists on `day`, not one of the tour; only of `cities` when they are given. */
  const customerOn = (day: number, cities?: readonly string[]) => {
    const known = Array.from({ length: FIRST_OF_YEAR + MORE_CUSTOMERS - 1 }, (_, index) => index).filter(
      (index) => index >= 2 && (index < FIRST_OF_YEAR || comesOn(index) < day) && (!cities || cities.includes(cityOf(index))),
    );
    return random.pick(known);
  };

  // -------------------------------------------------------------------------------------------------------------------
  // Time off, and the visits that fit around it.

  for (const away of TIME_OFF) {
    step(at(Math.min(away.from - 10, lastPastDay), "08:30"), async () => {
      const employeeId = made.employees[away.worker]!;
      await run.run(ANNA, saveTimeOff, { employeeId, kind: away.kind, startsAt: at(away.from, "00:00"), endsAt: at(away.to + 1, "00:00") });
    });
  }
  /** The workers in an order of the generator (Fisher-Yates), so the visits spread over the team. */
  const shuffled = (items: readonly Worker[]): Worker[] => {
    const result = [...items];
    for (let index = result.length - 1; index > 0; index--) {
      const other = random.int(0, index);
      [result[index], result[other]] = [result[other], result[index]];
    }
    return result;
  };
  const isAway = (worker: Worker, day: number) => TIME_OFF.some((away) => away.worker === worker && day >= away.from && day <= away.to);
  const minutesOf = (services: Service[]) => services.reduce((sum, key) => sum + SERVICES[key].minutes, 0);
  /**
   * A free time of a field worker on `day` for these services at this place, with room to travel, taken at once; null
   * when the day is full.
   */
  const takeTime = (day: number, services: Service[], place: Place, only?: Worker): { worker: Worker; start: string } | null => {
    const workers = only ? [only] : shuffled(FIELD_WORKERS);
    const minutes = minutesOf(services);
    for (const worker of workers) {
      if (isAway(worker, day)) continue;
      for (const start of startsFor(minutes)) {
        if (!hasRoom(kit.busy, worker, day, start, minutes, place)) continue;
        book(kit.busy, worker, day, start, minutes, place);
        return { worker, start };
      }
    }
    return null;
  };
  /** Which address of a customer a visit goes to: the first, or for a customer with a rental one of the two. */
  const addressFor = (customer: number) => (customer >= FIRST_OF_YEAR && customerOfYear(customer).second.address ? random.int(0, 1) : 0);
  const actorOf = (worker: Worker): Actor => (worker === "dina" ? DINA : ANNA);

  const pay = async (customer: number, invoiceId: string, amount: bigint, day: number) =>
    run.run(ANNA, recordOfflinePayment, {
      input: { customerId: made.customers[customer].id, method: random.pick(METHODS), amount: kit.money(amount), allocations: [{ invoiceId, amount: kit.money(amount) }], receivedOn: kit.dayOf(day) },
    });

  /**
   * The visit of an order and what follows it: held and confirmed when the order is made; for a past day, done with
   * its invoice issued, then paid in full, in part or not at all; for today and later, scheduled.
   */
  const visitAndMoney = (state: { order: string }, customer: number, which: number, services: Service[], when: { day: number; worker: Worker; start: string }, path: Path, confirmAt: Date) => {
    const minutes = minutesOf(services);
    const begin = at(when.day, when.start);
    const end = at(when.day, when.start, minutes);
    const visit = { id: "", invoice: "" };
    step(confirmAt, async () => {
      const addressId = addressesOf(customer)[which] ?? addressesOf(customer)[0];
      visit.id = (
        await run.run(ANNA, holdAppointment, {
          input: { orderId: state.order, kind: "ON_SITE", startsAt: begin, endsAt: end, addressId, locationId: locationOf(customer), employeeIds: [made.employees[when.worker]!] },
        })
      ).id;
      await run.run(ANNA, confirmOrder, { id: state.order });
    });
    if (when.day > lastPastDay) return;
    if (path === "customer_cancelled") {
      step(at(when.day - 1, "16:00", customer % 50), async () => void (await run.run(ANNA, customerCancelOrder, { id: state.order, reason: "We do not need it anymore." })));
      return;
    }
    if (path === "cancelled") {
      step(at(when.day - 1, "17:00", customer % 50), async () => void (await run.run(ANNA, cancelOrder, { id: state.order, reason: "The customer moved the job to next season." })));
      return;
    }
    if (path === "no_show") {
      step(at(when.day, when.start, 20), async () => void (await run.run(ANNA, customerAbsentAppointment, { id: visit.id, occurredAt: run.time, reason: "Nobody was home." })));
      step(at(when.day, "18:00", customer % 50), async () => void (await run.run(ANNA, cancelOrder, { id: state.order, reason: "The customer did not call back." })));
      return;
    }
    // The visit is done; the invoice of the order is issued right after it.
    const worker = actorOf(when.worker);
    step(
      end,
      async () => {
        await run.run(worker, startAppointment, { id: visit.id, occurredAt: new Date(begin.getTime() + 5 * MINUTE_MS) });
        await run.run(worker, finishAppointment, { id: visit.id, occurredAt: run.time, note: "Done." });
        visit.invoice = await kit.invoiceOf(state.order);
        await run.run(ANNA, issueInvoice, { id: visit.invoice });
      },
      { takes: { invoice: 1 } },
    );
    // The first customers of the last days pay today, so this week of the chart has money, also early on a Monday.
    if (when.day >= -3 && paidToday < PAID_TODAY) {
      paidToday += 1;
      step(todayTime(paidToday), async () => void (await pay(customer, visit.invoice, await kit.invoiceTotal(visit.invoice), 0)));
      return;
    }
    if (path === "unpaid") return;
    const paidOn = when.day + random.int(0, PAY_WITHIN_DAYS);
    if (paidOn > lastPastDay) return;
    step(at(paidOn, "16:00", customer % 60), async () => {
      const total = await kit.invoiceTotal(visit.invoice);
      await pay(customer, visit.invoice, path === "partial" ? total / BigInt(2) : total, paidOn);
    });
  };

  // -------------------------------------------------------------------------------------------------------------------
  // Orders of the year, made by the office: about one a working day, more in summer and winter.

  const pathOf = (visitDay: number): Path => {
    const roll = random.next();
    // Invoices fall due 14 days after the visit: those of visits 8 to 20 days ago fall due this week, on any day of it,
    // so the block "Cash this week" has data. The last weeks have more open invoices for the blocks Unpaid and Overdue.
    if (visitDay >= -20 && visitDay <= -8 && roll < 0.55) return "unpaid";
    if (visitDay >= -20 && roll < 0.3) return "unpaid";
    if (roll < 0.06) return "unpaid";
    if (roll < 0.1) return "partial";
    if (roll < 0.14) return "cancelled";
    if (roll < 0.16) return "no_show";
    if (roll < 0.18) return "declined";
    if (roll < 0.2) return "request_cancelled";
    if (roll < 0.23) return "customer_cancelled";
    return "paid";
  };
  const order = (customer: number, which: number, madeAt: Date, services: Service[], when: { day: number; worker: Worker; start: string } | null, path: Path) => {
    const state = { order: "" };
    step(
      madeAt,
      async () => {
        const lines = services.map((key) => ({ catalogItemId: made.services[key]!, quantity: LINE_ONE, fulfilment: "APPOINTMENT" as const }));
        state.order = (await run.run(ANNA, createOrder, { input: { customerId: made.customers[customer].id, addressId: made.customers[customer].addressId, locationId: locationOf(customer), lines } })).id;
      },
      { takes: { sales_order: 1 } },
    );
    const next = new Date(madeAt.getTime() + MINUTE_MS);
    if (path === "declined") return step(new Date(madeAt.getTime() + 60 * MINUTE_MS), async () => void (await run.run(ANNA, declineOrder, { id: state.order, reason: "We do not work on this kind of system." })));
    if (path === "request_cancelled") return step(new Date(madeAt.getTime() + 24 * 60 * MINUTE_MS), async () => void (await run.run(ANNA, customerCancelOrder, { id: state.order, reason: "Fixed it alone." })));
    if (when) visitAndMoney(state, customer, which, services, when, path, next);
  };

  for (let day = -DEMO_PAST_DAYS + 12; day <= 14; day++) {
    const weekday = new Date(`${addDays(today, day)}T12:00:00Z`).getUTCDay();
    const month = Number(addDays(today, day).slice(5, 7));
    // Busy seasons: AC in summer, heating in winter.
    const busy = [6, 7, 8, 12, 1].includes(month) ? 0.25 : 0;
    const count = day === 0 ? 0 : weekday === 0 ? (random.chance(SUNDAY_ORDER_CHANCE) ? 1 : 0) : 1 + (random.chance(SECOND_ORDER_CHANCE + busy) ? 1 : 0);
    for (let number = 0; number < count; number++) {
      const services = random.pick(ORDER_SERVICES);
      const madeDay = Math.min(day - random.int(1, 6), lastPastDay);
      const customer = customerOn(madeDay);
      const which = addressFor(customer);
      const when = takeTime(day, services, placeOfCustomer(customer, which));
      if (!when) continue;
      order(customer, which, at(madeDay, "09:00", random.int(0, 300)), services, { day, ...when }, day > lastPastDay ? "paid" : pathOf(day));
    }
  }
  // Today: a visit for each field worker who is not away, so /work shows them. Two of them go to the customers of the
  // third and second location, so the calendar of each location has visits today: it opens on the newest one. Not
  // the visit of Dina, whose day the tour already fills.
  const TODAY_CITIES: (readonly string[] | undefined)[] = [undefined, THIRD_LOCATION.cities, SECOND_LOCATION.cities];
  for (const [place, worker] of FIELD_WORKERS.entries()) {
    for (let number = 0; number < TODAY_VISITS_PER_WORKER; number++) {
      const services = random.pick(ORDER_SERVICES);
      const customer = customerOn(-3, number === 0 ? TODAY_CITIES[place] : undefined);
      const which = addressFor(customer);
      const when = takeTime(0, services, placeOfCustomer(customer, which), worker);
      if (when) order(customer, which, at(-3, "13:00", place * 5), services, { day: 0, ...when }, "paid");
    }
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Leads of customers with a quote, and what the customer did with it.

  for (let day = -DEMO_PAST_DAYS + 15; day <= lastPastDay; day += random.int(2, 4)) {
    const customer = customerOn(day);
    const known = customer < FIRST_OF_YEAR ? CUSTOMERS[customer] : customerOfYear(customer);
    const lead = { id: "" };
    const quote = { id: "" };
    const services = random.pick(ORDER_SERVICES);
    step(at(day, "08:00", random.int(0, 120)), async () => {
      lead.id = (
        await run.run(ANNA, saveLead, {
          input: {
            sourceId: await kit.sourceId(random.pick(["Phone", "Website", "Email", "Referral"])),
            customerId: made.customers[customer].id,
            contactName: known.contactName ?? known.name,
            contactPhone: known.phone,
            contactEmail: known.email,
            need: `${SERVICES[services[0]].name} at ${known.address.line1}.`,
          },
        })
      ).id;
    });
    const quotedAt = at(day + 1, "11:00", customer % 60);
    if (quotedAt > kit.now) continue;
    step(
      quotedAt,
      async () => {
        const lines = services.map((key) => ({ catalogItemId: made.services[key]!, quantity: LINE_ONE }));
        quote.id = (
          await run.run(ANNA, saveQuote, {
            input: { leadId: lead.id, customerId: made.customers[customer].id, locationId: locationOf(customer), addressId: made.customers[customer].addressId, lines, validUntil: addDays(kit.dayOf(day + 1), QUOTE_VALID_DAYS) },
          })
        ).id;
        await run.run(ANNA, submitQuote, { id: quote.id });
      },
      { takes: { quote: 1 } },
    );
    // A quote of the last week is still open: sent, or seen by the customer.
    if (day >= -7) {
      if (random.chance(0.5) && day + 2 <= lastPastDay) step(at(day + 2, "19:00"), async () => void (await run.run("customer", viewQuote, { id: quote.id })));
      continue;
    }
    const roll = random.next();
    if (roll < 0.15) {
      step(at(day + 4, "20:00"), async () => void (await run.run("customer", declineQuoteByLink, { id: quote.id, reason: "We chose to wait." })));
    } else if (roll < 0.27) {
      // Never answered: the quote expires after QUOTE_VALID_DAYS, by its timer.
      if (day + 2 + QUOTE_VALID_DAYS > lastPastDay) step(at(day + 2, "19:00"), async () => void (await run.run("customer", viewQuote, { id: quote.id })));
    } else if (roll < 0.32) {
      step(at(day + 5, "10:00"), async () => void (await run.run(ANNA, withdrawQuote, { id: quote.id, reason: "The customer found the part alone." })));
    } else {
      const state = { order: "" };
      step(at(day + 2, "18:00"), async () => void (await run.run("customer", viewQuote, { id: quote.id })));
      step(
        at(day + 2, "18:05"),
        async () => {
          await run.run("customer", acceptQuoteByLink, { id: quote.id, signedName: known.contactName ?? known.name, ip: null });
          state.order = await run.read(async (tx) => (await tx.salesOrder.findFirstOrThrow({ where: { quoteId: quote.id }, select: { id: true } })).id);
        },
        { takes: { sales_order: 1 } },
      );
      const visitDay = day + 2 + random.int(2, 8);
      const when = visitDay <= 14 ? takeTime(visitDay, services, placeOfCustomer(customer, 0)) : null;
      if (when) visitAndMoney(state, customer, 0, services, { day: visitDay, ...when }, visitDay > lastPastDay ? "paid" : random.chance(0.85) ? "paid" : "unpaid", at(day + 3, "09:00", customer % 60));
    }
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Leads of people who are not customers yet, in each stage of the pipeline.

  for (let number = 0; number < 60; number++) {
    const day = -DEMO_PAST_DAYS + 20 + Math.floor((number * (DEMO_PAST_DAYS - 20)) / 60);
    const person = prospectOfYear(number);
    const lead = { id: "" };
    step(at(day, "12:00", number), async () => {
      lead.id = (
        await run.run(ANNA, saveLead, {
          input: { sourceId: await kit.sourceId(random.pick(["Phone", "Website", "Email", "Referral", "Other"])), contactName: person.name, contactPhone: person.phone, contactEmail: person.email, need: random.pick(QUESTIONS)[0] },
        })
      ).id;
    });
    // The newest stay new; older ones were called, qualified, lost or turned out to be no lead.
    if (day >= -5) continue;
    const roll = random.next();
    step(at(day + 1, "10:00", number), async () => void (await run.run(ANNA, contactLead, { id: lead.id })));
    if (roll < 0.3) continue;
    if (roll < 0.5) {
      step(at(day + 2, "10:00", number), async () => void (await run.run(ANNA, qualifyLead, { id: lead.id })));
    } else if (roll < 0.9) {
      step(at(day + 3, "10:00", number), async () => void (await run.run(ANNA, loseLead, { id: lead.id, reason: "Chose another company." })));
    } else {
      step(at(day + 1, "11:00", number), async () => void (await run.run(ANNA, disqualifyLead, { id: lead.id, reason: "not_served" })));
    }
  }

  for (let number = 0; number < LEADS_TODAY; number++) {
    const person = prospectOfYear(60 + number);
    step(todayTime(30 + number * 10), async () => {
      await run.run(ANNA, saveLead, {
        input: { sourceId: await kit.sourceId("Phone"), contactName: person.name, contactPhone: person.phone, contactEmail: person.email, need: QUESTIONS[number][0] },
      });
    });
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Chats of the year, answered by the office; two wait for a person now.

  for (let number = 0; number < 36; number++) {
    const day = -DEMO_PAST_DAYS + 20 + number * 9;
    if (day > lastPastDay) break;
    const [question, answer] = QUESTIONS[number % QUESTIONS.length];
    const by = number % 3 === 0 ? BEN : ANNA;
    step(at(day, "13:00", number), async () => {
      const channel = { channelId: made.widgetId, visitorHash: `demo-year-visitor-${number}` };
      const { conversationId } = await run.run("visitor", receiveVisitorMessage, { ...channel, clientId: newId(), body: question });
      if (number % 12 === 5) {
        await run.run(ANNA, markConversationSpam, { id: conversationId });
        return;
      }
      await run.run(by, acceptConversation, { id: conversationId });
      await run.run(by, sendMessage, { conversationId, body: answer });
      await run.run(by, resolveConversation, { id: conversationId });
    });
  }
  for (const [number, minutesAgo] of [
    [100, 45],
    [101, 95],
  ] as const) {
    step(kit.recent(minutesAgo), async () => {
      const channel = { channelId: made.widgetId, visitorHash: `demo-year-visitor-${number}` };
      await run.run("visitor", receiveVisitorMessage, { ...channel, clientId: newId(), body: QUESTIONS[number % QUESTIONS.length][0] });
    });
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Tasks of the office: done in the past, some late, some for the next days.

  const members = async () => run.read((tx) => tx.membership.findMany({ where: { userId: { in: [DEMO_LOGINS.specialist.id, DEMO_LOGINS.operations.id, DEMO_LOGINS.owner.id] } }, select: { id: true } }));
  const TASKS = ["Order parts for", "Call back", "Send photos to", "Check the warranty of", "Plan a second visit for"];
  for (let number = 0; number < 24; number++) {
    const due = -DEMO_PAST_DAYS + 30 + number * 14;
    const dueDay = Math.min(due, 6);
    const madeDay = Math.min(dueDay - 3, lastPastDay);
    const customer = customerOn(madeDay);
    const name = customer < FIRST_OF_YEAR ? CUSTOMERS[customer].name : customerOfYear(customer).name;
    const task = { id: "" };
    step(at(madeDay, "08:15", number), async () => {
      const assignees = await members();
      task.id = (await run.run(ANNA, saveTask, { input: { title: `${TASKS[number % TASKS.length]} ${name}`, assigneeId: assignees[number % assignees.length].id, dueAt: at(dueDay, "12:00") } })).id;
    });
    // Done on time, except two that are late now.
    if (dueDay <= -3 && number % 11 !== 3) step(at(dueDay - 1, "17:00", number), async () => void (await run.run(number % 2 === 0 ? BEN : ANNA, completeTask, { id: task.id })));
  }

  // -------------------------------------------------------------------------------------------------------------------
  // A full calendar from two days ago to the end of next week: each field worker who is not away gets up to
  // FULL_DAY_VISITS more visits a day, in the times that are still free. Each goes to the customer, of a few, nearest
  // to the other visits of that worker that day, so the day has short ways and room for its visits. Visits of the past
  // days are done and billed. Last, so the visits above keep their times.

  /** The customer of a few that is nearest to the visits of the worker on the day, and the address there. */
  const nearby = (worker: Worker, day: number) => {
    const visits = kit.busy.get(`${worker}|${day}`) ?? [];
    let best = { customer: 0, which: 0, minutes: Number.POSITIVE_INFINITY };
    for (let choice = 0; choice < NEARBY_CHOICES; choice++) {
      const customer = customerOn(-3);
      const which = addressFor(customer);
      const place = placeOfCustomer(customer, which);
      const minutes = visits.length === 0 ? 0 : Math.min(...visits.map((visit) => demoTravel(visit.place, place)));
      if (minutes < best.minutes) best = { customer, which, minutes };
    }
    return best;
  };

  for (let day = FULL_FROM_DAY; day <= FULL_TO_DAY; day++) {
    const weekday = new Date(`${addDays(today, day)}T12:00:00Z`).getUTCDay();
    if (weekday === 0) continue;
    FIELD_WORKERS.forEach((worker, place) => {
      for (let number = 0; number < FULL_DAY_VISITS; number++) {
        const services = random.pick(ORDER_SERVICES);
        const { customer, which } = nearby(worker, day);
        const when = takeTime(day, services, placeOfCustomer(customer, which), worker);
        if (!when) return;
        // Made on the morning two days ago, or the day before the visit, always after the order of the tour.
        const madeDay = Math.max(FULL_FROM_DAY, Math.min(day - 1, lastPastDay));
        const madeAt = madeDay === FULL_FROM_DAY ? at(madeDay, "06:00", place * 5 + number) : at(madeDay, "09:00", place * 5 + number);
        order(customer, which, madeAt, services, { day, ...when }, day > lastPastDay ? "paid" : "unpaid");
      }
    });
  }

  return steps;
}
