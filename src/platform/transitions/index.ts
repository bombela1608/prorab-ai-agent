import { RefusedError, type CommandScope } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { eventBus } from "@/platform/events";
import { isUuid, newId } from "@/platform/ids";
import { WORKFLOWS, type RecordRow, type TransitionData, type Workflow } from "./definitions";

export * from "./definitions";

// The only way to change a status. See docs/state-machines.md#execution-rules and MVP-B5.

/** The event that history and events use for a new record. See rule 8 of the execution rules. */
export const CREATED_EVENT = "created";

/** A record of a workflow: its table is the machine of the workflow. */
export interface RecordRef {
  workflow: Workflow;
  id: string;
}

export type TransitionResult =
  | { ok: true; from: string | null; to: string; eventId: string; repeated: boolean }
  | { ok: false; errors: UserError[] };

const IDENTIFIER = /^[a-z_]+$/;

// The table name comes from a definition in code, never from a request. Checked anyway, because it is put into SQL.
function table(workflow: Workflow): string {
  if (!IDENTIFIER.test(workflow.machine)) throw new Error(`Not a table name: ${workflow.machine}`);
  return `"${workflow.machine}"`;
}

/** The workflow of a machine name, such as `sales_order`. Null for an unknown name. */
export function workflowOf(machine: string): Workflow | null {
  return WORKFLOWS.get(machine) ?? null;
}

function actorId(scope: CommandScope): string | null {
  return scope.actor.id && isUuid(scope.actor.id) ? scope.actor.id : null;
}

async function record(scope: CommandScope, ref: RecordRef, lock: boolean): Promise<RecordRow | null> {
  const rows = await scope.tx.$queryRawUnsafe<RecordRow[]>(
    `select * from ${table(ref.workflow)} where id = $1::uuid${lock ? " for update" : ""}`,
    ref.id,
  );
  return rows[0] ?? null;
}

const refused = (...errors: UserError[]): TransitionResult => ({ ok: false, errors });

/** The reason of CONFLICT when an event id comes again with another event. */
export const EVENT_ID_REUSED = "event_id_reused";

/**
 * Sends an event to a record: locks its row, finds the row of the definition for its status and the event, checks the
 * guard, and saves status, history and event in the transaction of the scope. Then it runs the effects in the same
 * transaction. The same event id again returns the earlier result and changes nothing.
 * Must run inside withTenant, as every command does.
 * Cost: one locked read and one update of the record, one read of state_transition for a given event id, two inserts.
 */
export async function transition(scope: CommandScope, ref: RecordRef, event: string, data: TransitionData = {}): Promise<TransitionResult> {
  const { workflow } = ref;
  const eventId = data.eventId ?? newId();
  // The lock comes first: a send of the same event id at the same time waits for it, then finds the earlier row (#137).
  // Rows that come before this one in the order of locks are locked before it.
  if (workflow.lockFirst) await workflow.lockFirst(scope, ref.id);
  const current = await record(scope, ref, true);
  if (!current) return refused({ code: "NOT_FOUND", message: `No ${workflow.machine} has this id.`, field: ["id"] });
  if (data.eventId) {
    const earlier = await scope.tx.stateTransition.findUnique({
      where: { tenantId_eventId_entityType_entityId: { tenantId: scope.tenantId, eventId, entityType: workflow.machine, entityId: ref.id } },
    });
    if (earlier && earlier.event !== event) {
      return refused({ code: "CONFLICT", reason: EVENT_ID_REUSED, message: `The event id was used for the event ${earlier.event}.` });
    }
    if (earlier) return { ok: true, from: earlier.fromState, to: earlier.toState, eventId, repeated: true };
  }
  if (data.version != null && data.version !== current.version) {
    return refused({ code: "CONFLICT", reason: "version_old", message: `The ${workflow.machine} was changed in the meantime.` });
  }

  const candidates = workflow.rows.filter((row) => row.from === current.status && row.event === event);
  if (candidates.length === 0) {
    return refused({ code: "INVALID_TRANSITION", message: `The event ${event} is not allowed in the status ${current.status}.` });
  }
  const input = { scope, record: current, data };
  let chosen = null;
  let firstRefusal: UserError | null = null;
  for (const candidate of candidates) {
    const refusal = candidate.guard ? await candidate.guard(input) : null;
    if (!refusal) {
      chosen = candidate;
      break;
    }
    firstRefusal ??= refusal;
  }
  if (!chosen) return refused(firstRefusal!);

  const occurredAt = data.occurredAt ?? scope.now;
  // Column names come from the workflow definitions in the code, never from a request.
  const emptied = workflow.onlyIn && chosen.to !== workflow.onlyIn.status ? workflow.onlyIn.columns.map((column) => `, ${column} = null`).join("") : "";
  await scope.tx.$executeRawUnsafe(
    `update ${table(workflow)} set status = $1, version = version + 1, updated_at = $2${emptied} where id = $3::uuid`,
    chosen.to,
    scope.now,
    ref.id,
  );
  await scope.tx.stateTransition.create({
    data: {
      id: newId(),
      tenantId: scope.tenantId,
      entityType: workflow.machine,
      entityId: ref.id,
      fromState: current.status,
      event,
      toState: chosen.to,
      actorType: scope.actor.type,
      actorId: actorId(scope),
      reason: data.reason ?? null,
      eventId,
      occurredAt,
    },
  });
  await eventBus().publish(scope.tx, {
    id: newId(),
    type: `${workflow.machine}.${event}`,
    tenantId: scope.tenantId,
    occurredAt,
    entity: { type: workflow.machine, id: ref.id },
    data: { from: current.status, to: chosen.to, eventId, ...(data.values ?? {}) },
  });
  for (const effect of chosen.effects ?? []) await effect({ ...input, to: chosen.to });
  return { ok: true, from: current.status, to: chosen.to, eventId, repeated: false };
}

/**
 * The same as transition, for an effect on another record: a refusal throws, so the whole command rolls back and the
 * first record is unchanged too. executeCommand returns the errors as the result.
 */
export async function mustTransition(scope: CommandScope, ref: RecordRef, event: string, data: TransitionData = {}): Promise<void> {
  const result = await transition(scope, ref, event, data);
  if (!result.ok) throw new RefusedError(result.errors);
}

/**
 * Writes the history of a new record: an empty `from`, the event `created`, and its first status. Publishes
 * `<machine>.created`. Every command that creates a record with a status calls it.
 */
export async function created(scope: CommandScope, ref: RecordRef): Promise<void> {
  const current = await record(scope, ref, false);
  if (!current) throw new Error(`created() was called for a ${ref.workflow.machine} that does not exist: ${ref.id}`);
  const eventId = newId();
  await scope.tx.stateTransition.create({
    data: {
      id: newId(),
      tenantId: scope.tenantId,
      entityType: ref.workflow.machine,
      entityId: ref.id,
      fromState: null,
      event: CREATED_EVENT,
      toState: current.status,
      actorType: scope.actor.type,
      actorId: actorId(scope),
      eventId,
      occurredAt: scope.now,
    },
  });
  await eventBus().publish(scope.tx, {
    id: newId(),
    type: `${ref.workflow.machine}.${CREATED_EVENT}`,
    tenantId: scope.tenantId,
    occurredAt: scope.now,
    entity: { type: ref.workflow.machine, id: ref.id },
    data: { to: current.status, eventId },
  });
}

/**
 * Ends the open timers of a record for one event, as when a newer one replaces them: they are marked done and never
 * fire (#137).
 */
export async function endTimers(scope: CommandScope, ref: RecordRef, event: string): Promise<void> {
  await scope.tx.timer.updateMany({
    where: { entityType: ref.workflow.machine, entityId: ref.id, event, doneAt: null },
    data: { doneAt: scope.now, updatedAt: scope.now, version: { increment: 1 } },
  });
}

/**
 * Starts a timer: the event is sent to the record at `fireAt`. A timer for the same record, event and time exists once.
 * When it fires after the status has changed, the event is refused and the timer does nothing.
 */
export async function startTimer(scope: CommandScope, ref: RecordRef, event: string, fireAt: Date): Promise<void> {
  await scope.tx.timer.createMany({
    data: [{ id: newId(), tenantId: scope.tenantId, entityType: ref.workflow.machine, entityId: ref.id, event, fireAt }],
    skipDuplicates: true,
  });
}
