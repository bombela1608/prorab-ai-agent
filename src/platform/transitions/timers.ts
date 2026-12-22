import { RefusedError, type CommandScope } from "@/platform/commands";
import type { Actor } from "@/platform/context";
import { errorReporter } from "@/platform/error-reporter";
import { errorFields, log } from "@/platform/log";
import { asSystem, STOPPED_STATUSES, withTenant } from "@/platform/tenancy";
import { transition, workflowOf } from "./index";

// Timers are events too. A timer is checked against the current status when it fires, so a late one is refused rather
// than applied, and then does nothing. See rule 4 of docs/state-machines.md#execution-rules.

/** A timer that failed is tried again after this time: the worker holds it this long. */
export const TIMER_RETRY_MS = 60_000;

/** Timers taken in one round. */
export const TIMER_BATCH = 50;

/** Who sends the event of a timer. */
export const TIMER_ACTOR: Actor = { type: "system", id: null };

interface TimerRow {
  id: string;
  tenant_id: string;
  entity_type: string;
  entity_id: string;
  event: string;
}

/**
 * Sends the events of the due timers. Each timer is taken with FOR UPDATE SKIP LOCKED and held for TIMER_RETRY_MS;
 * its event and `done_at` are saved in one transaction of its company, so a timer fires at most once.
 * The id of the timer is the event id, so a repeat after a crash changes nothing.
 * Cost: one claiming update per round, one transaction per timer. Returns the number of timers handled. `only` limits
 * the round to one company, for tests that move the clock and for the build of the demo company; without it, timers of
 * the demo company wait. Cost of that: one read of the demo companies by the subquery.
 */
export async function fireDueTimers(now: Date, only: { tenantId?: string } = {}): Promise<number> {
  const until = new Date(now.getTime() + TIMER_RETRY_MS);
  // Tests that move the clock forward limit the round to their own company, so timers of other tests stay.
  const tenantId = only.tenantId ?? null;
  const due = await asSystem(
    (tx) => tx.$queryRaw<TimerRow[]>`
      update timer set claimed_until = ${until}, updated_at = ${now}
      where id in (
        select id from timer
        where done_at is null and fire_at <= ${now} and (claimed_until is null or claimed_until <= ${now})
          and (${tenantId}::uuid is null or tenant_id = ${tenantId}::uuid)
          -- Timers of a company that is being deleted or deleted wait; the purge deletes them. Timers of the company
          -- itself still fire, as its events still run (#325).
          and (entity_type = 'tenant' or tenant_id not in (select id from tenant where status = any(${STOPPED_STATUSES as string[]}::text[])))
          -- Timers of the demo company never fire on their own: its held times and unconfirmed orders stay as the script
          -- left them (PILOT-B11). The build of a copy limits the round to the copy and fires them at the time of its steps.
          and (${tenantId}::uuid is not null or tenant_id not in (select id from tenant where is_demo))
        order by fire_at
        limit ${TIMER_BATCH}
        for update skip locked
      )
      returning id, tenant_id, entity_type, entity_id, event`,
  );
  let handled = 0;
  for (const timer of due) {
    const workflow = workflowOf(timer.entity_type);
    try {
      await withTenant(timer.tenant_id, async (tx) => {
        if (workflow) {
          const scope: CommandScope = { tx, tenantId: timer.tenant_id, actor: TIMER_ACTOR, requestId: timer.id, now, can: () => true };
          const result = await transition(scope, { workflow, id: timer.entity_id }, timer.event, { eventId: timer.id });
          if (!result.ok) log.info("Timer fired after the status changed; nothing to do", { timerId: timer.id, code: result.errors[0].code });
        } else {
          log.error("Timer of an unknown workflow", { timerId: timer.id, entityType: timer.entity_type });
        }
        await tx.timer.update({ where: { id: timer.id }, data: { doneAt: now, updatedAt: now, version: { increment: 1 } } });
      });
      handled += 1;
    } catch (error) {
      if (error instanceof RefusedError) {
        // An effect of the event refused, such as a second record that moved on meanwhile. As a refused event (rule 4):
        // nothing of it is saved, the timer is done, and the refusal is reported once instead of every round (#137).
        await withTenant(timer.tenant_id, (tx) => tx.timer.update({ where: { id: timer.id }, data: { doneAt: now, updatedAt: now, version: { increment: 1 } } }));
        log.warn("Timer refused by an effect; nothing done", { timerId: timer.id, ...errorFields(error) });
        errorReporter().report(error, { tenantId: timer.tenant_id });
        handled += 1;
        continue;
      }
      // The hold ends after TIMER_RETRY_MS, and the next round takes the timer again.
      log.warn("Timer failed, tried again later", { timerId: timer.id, ...errorFields(error) });
      errorReporter().report(error, { tenantId: timer.tenant_id });
    }
  }
  return handled;
}
