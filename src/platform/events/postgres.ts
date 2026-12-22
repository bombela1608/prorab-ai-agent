import { errorReporter } from "@/platform/error-reporter";
import { DEMO_SLUG } from "@/platform/demo";
import { errorFields, log } from "@/platform/log";
import { asSystem, STOPPED_STATUSES } from "@/platform/tenancy";
import { createJobGroups, JOB_GROUP_SHARED_LIMITS, type JobGroup } from "./groups";
import type { DomainEvent, EventBus, StartOptions } from "./index";
import { liveUpdates, type LiveUpdates } from "@/platform/live";
import { wakeOnCommit } from "./wake";

// The postgres adapter of EventBus: events are rows of outbox_event, written in the transaction of the change and
// delivered by the worker. See MVP-B5 in docs/milestones/mvp/backend.md.

/** The entity type of the company itself, whose events run in every status. */
const COMPANY_ENTITY = "tenant";

/** Waits before the 2nd, 3rd, ... attempt of a failed event. After the last one the event is marked as failed. */
export const RETRY_DELAYS_MS = [10_000, 60_000, 10 * 60_000, 60 * 60_000, 6 * 60 * 60_000];

/**
 * How long a worker holds an event it took. While the handler runs, the worker renews the hold. If the worker dies,
 * another worker takes the event after this time and runs its handlers again, which every handler allows.
 * PILOT-B1: a killed job runs again within 3 minutes.
 */
export const CLAIM_LEASE_MS = 2 * 60_000;

/** How often a running job renews its hold. A quarter of the hold, so 3 lost renewals in a row still leave it held. */
export const CLAIM_RENEW_MS = CLAIM_LEASE_MS / 4;

interface OutboxRow {
  id: string;
  tenant_id: string;
  event_type: string;
  entity_type: string;
  entity_id: string;
  payload: { occurredAt: string; data: Record<string, unknown> };
  attempts: number;
  /** The status of the company when the event was claimed, read in the claim itself (#325). */
  tenant_status: string | null;
}

const toEvent = (row: OutboxRow): DomainEvent => ({
  id: row.id,
  type: row.event_type,
  tenantId: row.tenant_id,
  occurredAt: new Date(row.payload.occurredAt),
  entity: { type: row.entity_type, id: row.entity_id },
  data: row.payload.data,
});

/** Every try of an event ended with its worker stopped in the handler, so the event failed for good. */
export class WorkerStoppedError extends Error {
  constructor(tries: number) {
    super(`The worker stopped during each of ${tries} tries of the handler.`);
    this.name = "WorkerStoppedError";
  }
}

export interface PostgresEventBus extends EventBus {
  /**
   * How long the event that has waited longest for a worker has waited, in ms, or null when none waits. An event
   * waits from when it is due: when published, or when its retry delay or a dead worker's hold ended. One in its
   * retry delay, or held by a running job, does not wait. The worker writes it to the log, and the alarm EventWaits
   * reads it. `only` limits it to one company, for tests. Events of a demo company that the worker leaves to the build
   * or the purge do not count.
   */
  oldestWaitingMs(now: Date, only?: { tenantId?: string }): Promise<number | null>;
}

export interface PostgresEventBusOptions {
  /** How often a running job renews its hold. Tests make it short. Default: CLAIM_RENEW_MS. */
  renewEveryMs?: number;
  /** Time limits of the handlers per group. Tests make them short. Default: JOB_GROUP_TIME_LIMITS_MS. */
  timeLimitsMs?: Partial<Record<JobGroup, number>>;
  /** The live updates that carry the wake of a new event. Default: the adapter of LIVE_ADAPTER. */
  live?: LiveUpdates;
}

/**
 * What `last_error` keeps of an error: its name and code, as errorFields gives them to the log. The message stays out,
 * because a handler may put an email address or a name in it; the error reporter gets the whole error.
 */
export function lastErrorOf(error: unknown): string {
  const { errorName, errorCode } = errorFields(error);
  return errorCode ? `${errorName} (${errorCode})` : errorName;
}

export function createPostgresEventBus(options: PostgresEventBusOptions = {}): PostgresEventBus {
  const groups = createJobGroups(options.timeLimitsMs);
  const renewEveryMs = options.renewEveryMs ?? CLAIM_RENEW_MS;

  async function settle(row: OutboxRow, now: Date, error: unknown | null) {
    if (error === null) {
      await asSystem((tx) => tx.$executeRaw`update outbox_event set published_at = ${now}, next_attempt_at = null, claimed_at = null where id = ${row.id}::uuid`);
      return;
    }
    // The claim counted this try already.
    const attempts = row.attempts;
    const message = lastErrorOf(error);
    if (attempts > RETRY_DELAYS_MS.length) {
      await asSystem(
        (tx) =>
          tx.$executeRaw`update outbox_event set attempts = ${attempts}, failed_at = ${now}, next_attempt_at = null, claimed_at = null, last_error = ${message} where id = ${row.id}::uuid`,
      );
      errorReporter().report(error, { tenantId: row.tenant_id });
      log.error("Event failed for good", { eventId: row.id, type: row.event_type, attempts });
      return;
    }
    const next = new Date(now.getTime() + RETRY_DELAYS_MS[attempts - 1]);
    await asSystem(
      (tx) => tx.$executeRaw`update outbox_event set attempts = ${attempts}, next_attempt_at = ${next}, claimed_at = null, last_error = ${message} where id = ${row.id}::uuid`,
    );
    log.warn("Event handler failed, tried again later", { eventId: row.id, type: row.event_type, attempts, next: next.toISOString() });
  }

  /**
   * Takes waiting events of one group with FOR UPDATE SKIP LOCKED, so several workers never take the same one, and
   * holds each for CLAIM_LEASE_MS. The default group takes every type that no other group names. Taking an event counts
   * a try, so a handler that stops the worker each time still uses up its tries. A group with a limit across workers
   * (JOB_GROUP_SHARED_LIMITS) takes only the places that no worker uses: cost one more lock and count. Without a
   * company, events of a demo company outside the address `demo` wait: cost one read of the demo companies by the
   * subquery.
   */
  async function claim(group: JobGroup, limit: number, now: Date, tenantId: string | null): Promise<OutboxRow[]> {
    const types = groups.typesOf(group);
    if ("only" in types && types.only.length === 0) return [];
    const only = "only" in types ? types.only : null;
    const except = "except" in types ? types.except : [];
    const lease = new Date(now.getTime() + CLAIM_LEASE_MS);
    const shared = JOB_GROUP_SHARED_LIMITS[group];
    return asSystem(async (tx) => {
      let take = limit;
      if (shared !== undefined) {
        // Claims of the group wait for each other across workers, so two cannot both see a free place (#107).
        await tx.$executeRaw`select pg_advisory_xact_lock(hashtext(${`outbox_event:${group}`}))`;
        const [{ running }] = await tx.$queryRaw<{ running: number }[]>`
          select count(*)::int as running from outbox_event
          where claimed_at is not null and published_at is null and failed_at is null and next_attempt_at > ${now}
            and (${only}::text[] is null or event_type = any(${only}::text[]))
            and not (event_type = any(${except}::text[]))`;
        take = Math.min(limit, shared - running);
        if (take <= 0) return [];
      }
      return tx.$queryRaw<OutboxRow[]>`
        update outbox_event set next_attempt_at = ${lease}, attempts = attempts + 1, claimed_at = ${now}
        where id in (
          select id from outbox_event
          where published_at is null and failed_at is null and (next_attempt_at is null or next_attempt_at <= ${now})
            and (${only}::text[] is null or event_type = any(${only}::text[]))
            and not (event_type = any(${except}::text[]))
            and (${tenantId}::uuid is null or tenant_id = ${tenantId}::uuid)
            -- Events of a demo company outside the address demo wait: a copy in build delivers its own, limited to
            -- itself, at the time of its steps, and an old copy is deleted by the purge (PILOT-B11).
            and (${tenantId}::uuid is not null or tenant_id not in (select id from tenant where is_demo and slug <> ${DEMO_SLUG}))
          order by created_at
          limit ${take}
          for update skip locked
        )
        returning id, tenant_id, event_type, entity_type, entity_id, payload, attempts,
          (select t.status from tenant t where t.id = outbox_event.tenant_id) as tenant_status`;
    });
  }

  /**
   * Runs all handlers of one event, outside any transaction. While they run, the hold is renewed every renewEveryMs.
   * The new end is counted from `now` plus the real time of the job, so tests that move the clock stay consistent, and
   * a retry after a long job waits its full delay. Returns true if all succeeded.
   */
  async function handle(row: OutboxRow, now: Date): Promise<boolean> {
    // Every try so far was taken and never ended: each worker stopped in the handler. It is not run again.
    if (row.attempts > RETRY_DELAYS_MS.length + 1) {
      await settle(row, now, new WorkerStoppedError(row.attempts - 1));
      return false;
    }
    // Events of a company that is being deleted or deleted run no handler, so nothing is written behind the purge; the
    // steps of the company itself still run (#325). The status comes with the claim, so it costs no query. A purge that
    // starts between the claim and the handler is not seen: the handler may still write, and the guard of
    // purge_completed then finds the rows and refuses until the purge runs again.
    if (row.entity_type !== COMPANY_ENTITY && STOPPED_STATUSES.includes(row.tenant_status ?? "")) {
      log.info("Event of a company that is being deleted; no handler runs", { eventId: row.id, type: row.event_type });
      await settle(row, now, null);
      return true;
    }
    const event = toEvent(row);
    const started = Date.now();
    // The clock of the round moved on by the real time of the job: holds and retries count from there.
    const current = () => new Date(now.getTime() + (Date.now() - started));
    // Every renewal on its way: a slow one may still run when a later one has ended.
    const renewals = new Set<Promise<unknown>>();
    const renew = setInterval(() => {
      const until = new Date(current().getTime() + CLAIM_LEASE_MS);
      const renewal = asSystem(
        (tx) => tx.$executeRaw`update outbox_event set next_attempt_at = ${until} where id = ${row.id}::uuid and published_at is null and failed_at is null`,
      )
        .catch((error: unknown) => log.warn("The hold of an event was not renewed", { eventId: row.id, ...errorFields(error) }))
        .finally(() => renewals.delete(renewal));
      renewals.add(renewal);
    }, renewEveryMs);
    let failure: { error: unknown } | null = null;
    try {
      await groups.runHandlers(event);
    } catch (error) {
      failure = { error };
    } finally {
      clearInterval(renew);
    }
    // No renewal may land after the result and move a retry by a whole hold.
    await Promise.all(renewals);
    await settle(row, current(), failure ? failure.error : null);
    return failure === null;
  }

  /** Claims events for the free places of every group and starts their jobs. */
  async function start(now: Date, options: StartOptions = {}): Promise<Promise<boolean>[]> {
    const { onFinished } = options;
    const jobs: Promise<boolean>[] = [];
    for (const group of options.groups ?? groups.groups) {
      const free = groups.free(group);
      if (free <= 0) continue;
      for (const row of await claim(group, free, now, options.tenantId ?? null)) jobs.push(groups.run(group, () => handle(row, now), onFinished));
    }
    return jobs;
  }

  return {
    /** Also wakes the worker through LiveUpdates, with the transaction: only if it commits. Cost: one statement. */
    async publish(tx, event) {
      await tx.outboxEvent.create({
        data: {
          id: event.id,
          tenantId: event.tenantId,
          eventType: event.type,
          entityType: event.entity.type,
          entityId: event.entity.id,
          payload: { occurredAt: event.occurredAt.toISOString(), data: event.data } as object,
        },
      });
      await wakeOnCommit(options.live ?? liveUpdates(), tx, event);
    },

    on: groups.on,

    /**
     * Cost: one claiming update per group with free places and known types (at most 4), and per event one update for
     * its result and one per renewal.
     */
    async start(now, startOptions = {}) {
      return (await start(now, startOptions)).length;
    },

    idle: groups.idle,

    async deliver(now, only = {}) {
      const results = await Promise.all(await start(now, only));
      return results.filter(Boolean).length;
    },

    async oldestWaitingMs(now, only = {}) {
      const tenantId = only.tenantId ?? null;
      const [row] = await asSystem(
        (tx) => tx.$queryRaw<{ due: Date | null }[]>`
          select min(coalesce(next_attempt_at, created_at)) as due from outbox_event
          where published_at is null and failed_at is null and (next_attempt_at is null or next_attempt_at <= ${now})
            and (${tenantId}::uuid is null or tenant_id = ${tenantId}::uuid)
            and (${tenantId}::uuid is not null or tenant_id not in (select id from tenant where is_demo and slug <> ${DEMO_SLUG}))`,
      );
      return row?.due ? now.getTime() - row.due.getTime() : null;
    },
  };
}

/** Starts a failed event again, for `npm run events:retry -- <id>`. Returns false if no failed event has this id. */
export async function retryFailedEvent(id: string): Promise<boolean> {
  const changed = await asSystem(
    (tx) => tx.$executeRaw`
      update outbox_event set failed_at = null, attempts = 0, next_attempt_at = null, last_error = null
      where id = ${id}::uuid and failed_at is not null`,
  );
  return changed > 0;
}
