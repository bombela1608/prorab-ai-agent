import { provisionCompany } from "@/modules/company/provision";
import { setUpCompany } from "@/modules/company/workspace";
import type { CommandScope } from "@/platform/commands";
import type { EventBus } from "@/platform/events";
import { newId } from "@/platform/ids";
import { asSystem } from "@/platform/tenancy";
import { created, MEMBERSHIP, mustTransition } from "@/platform/transitions";
import { addDays, dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { DEMO_LOGINS, DEMO_PAST_DAYS, LOCATION, type DemoLogin } from "./data";
import { demoModel, forgetDemoModel } from "@/modules/ai/model/demo";
import { DEMO_NUMBERS } from "./records";
import { DemoRun } from "./runner";
import { demoSteps, type Series, type Step } from "./script";

/** The company of the demo, without its address on the platform. */
export const DEMO_COMPANY = {
  legalName: "Bright Home Services",
  industry: "service_and_maintenance",
  country: "US",
  timeZone: "America/Los_Angeles",
  currency: "USD",
} as const;

export { DEMO_PAST_DAYS } from "./data";

export { DEMO_NUMBERS } from "./records";

/**
 * The first number of each series, so that the step that `marks` it gets the number of DEMO_NUMBERS: the steps run
 * sorted by time, and each takes its numbers in that order. A company that comes to the platform keeps its numbers, so
 * the demo company does not start at 1.
 */
export function firstNumbers(steps: readonly Step[]): Record<Series, number> {
  const result = {} as Record<Series, number>;
  for (const series of Object.keys(DEMO_NUMBERS) as Series[]) {
    let before = 0;
    let found = false;
    for (const step of steps) {
      if (step.marks === series) {
        found = true;
        break;
      }
      before += step.takes?.[series] ?? 0;
    }
    if (!found) throw new Error(`No step of the demo script takes the number ${DEMO_NUMBERS[series].prefix}${DEMO_NUMBERS[series].value}.`);
    if (before >= DEMO_NUMBERS[series].value) throw new Error(`${before} numbers of ${DEMO_NUMBERS[series].prefix} come before the one of the tour; it needs a higher value.`);
    result[series] = DEMO_NUMBERS[series].value - before;
  }
  return result;
}

/** Makes the logins of the demo, or takes them again: they are global and shared by every copy. */
async function ensureLogins(): Promise<void> {
  await asSystem(async (tx) => {
    for (const login of Object.values(DEMO_LOGINS) as DemoLogin[]) {
      const data = { email: login.email, fullName: login.fullName, isDemo: true };
      await tx.appUser.upsert({ where: { id: login.id }, create: { id: login.id, ...data }, update: data });
    }
  });
}

/** A demo login as an active member with its role and employee, with the history of an accepted invitation. */
async function addMember(scope: CommandScope, login: DemoLogin): Promise<void> {
  const { tx, tenantId, now } = scope;
  const role = await tx.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId, key: login.role } }, select: { id: true } });
  const membershipId = newId();
  await tx.membership.create({ data: { id: membershipId, tenantId, userId: login.id, email: login.email, roleId: role.id, status: MEMBERSHIP.initial, isOwner: false, createdAt: now, updatedAt: now } });
  await created(scope, { workflow: MEMBERSHIP, id: membershipId });
  await mustTransition(scope, { workflow: MEMBERSHIP, id: membershipId }, "invitation_accepted");
  await tx.employee.create({ data: { id: newId(), tenantId, membershipId, fullName: login.fullName, position: login.position, createdAt: now, updatedAt: now } });
}

export interface BuildOptions {
  /** The address of the copy on the platform. */
  slug: string;
  /** The event bus whose handlers run the events of the copy. The caller registers the handlers. */
  bus: EventBus;
  /** The real time of the build: today of the copy, and no step after it. */
  now?: Date;
  /** The id of the new company. The switch of copies.ts gives it, so it can move a failed copy out of the way. */
  id?: string;
  /**
   * False builds only the 8 weeks of the script, without the year of ./year.ts: about 15 seconds instead of 2 to 3
   * minutes. The tests of the switch and the purge use it; every real copy has the year.
   */
  withYear?: boolean;
}

/**
 * Builds a new copy of the demo company: the company with `is_demo`, its owner Anna Lopez and the other members of
 * DEMO_LOGINS, and then every step of the script, through the commands and event handlers of a real company. If a step
 * fails, it throws, and the copy stays unfinished under its own address. Returns the id and address of the copy.
 * Cost: about 5,300 commands, each one transaction, plus the timers and events of the copy after each step: about 3
 * minutes on a laptop, 7 to 8 in production, and about 23,000 rows.
 */
export async function buildDemoCompany(options: BuildOptions): Promise<{ id: string; slug: string }> {
  const now = options.now ?? new Date();
  const id = options.id ?? newId();
  const start = zonedToUtcOrThrow(addDays(dateInZone(now, DEMO_COMPANY.timeZone), -DEMO_PAST_DAYS), "07:00", DEMO_COMPANY.timeZone);
  const run = new DemoRun(id, options.bus, start, now);
  // Sorted by time; steps at the same time keep the order of the script.
  const steps = demoSteps(run, DEMO_COMPANY.timeZone, now, { withYear: options.withYear ?? true })
    .map((step, index) => ({ step, index }))
    .sort((a, b) => a.step.at.getTime() - b.step.at.getTime() || a.index - b.index)
    .map(({ step }) => step);
  const numbers = firstNumbers(steps);

  await ensureLogins();
  const owner = DEMO_LOGINS.owner;
  await provisionCompany(
    { id, slug: options.slug, ...DEMO_COMPANY, isDemo: true },
    {
      now: start,
      steps: {
        company: async (scope) => {
          await setUpCompany(scope, { userId: owner.id, email: owner.email, fullName: owner.fullName, ip: null }, DEMO_COMPANY.timeZone, LOCATION.address, { phone: LOCATION.phone, email: LOCATION.email });
          await addMember(scope, DEMO_LOGINS.specialist);
          await addMember(scope, DEMO_LOGINS.operations);
          await addMember(scope, DEMO_LOGINS.admin);
          await addMember(scope, DEMO_LOGINS.finance);
          await addMember(scope, DEMO_LOGINS.hr);
          for (const series of Object.keys(numbers) as Series[]) {
            await scope.tx.documentSequence.create({
              data: { id: newId(), tenantId: id, kind: series, prefix: DEMO_NUMBERS[series].prefix, nextValue: BigInt(numbers[series]), createdAt: start, updatedAt: start },
            });
          }
        },
      },
    },
  );
  // The copy answers with the demo model while it is built, and only with the answers that the script writes; without
  // one its conversations go to people (PILOT-B11). After the build the copy has no model.
  demoModel(id);
  try {
    await run.settle();
    for (const step of steps) {
      await run.at(step.at);
      await step.run();
    }
    await run.settle();
  } finally {
    forgetDemoModel(id);
  }
  return { id, slug: options.slug };
}
