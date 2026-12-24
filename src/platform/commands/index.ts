import { createHash } from "node:crypto";
import type { z } from "zod";
import type { RequestContext } from "@/platform/context";
import type { Database, Transaction } from "@/platform/db";
import { AppError, type UserError } from "@/platform/errors";
import { isUuid, newId } from "@/platform/ids";
import { insideTransaction, withTenant } from "@/platform/tenancy";

/** How long a stored answer is returned for a repeated key. See docs/api/README.md#graphql-conventions. */
export const IDEMPOTENCY_KEY_HOURS = 24;

import { IDEMPOTENCY_KEY_HEADER } from "./header";

export { IDEMPOTENCY_KEY_HEADER };

/**
 * Result of a command: a value, or the expected failures that the person caused.
 * A failure can carry the current record, as with `version_old`.
 */
export type CommandResult<Value> = { ok: true; value: Value } | { ok: false; errors: UserError[]; current?: unknown };

/** What `run` gets: the request context and the open transaction. */
export interface CommandScope extends RequestContext {
  tx: Transaction;
}

export interface Command<Input, Value> {
  /** Stable name, such as `order.confirm`. It is part of the stored request. */
  name: string;
  /** Permission from docs/api/permissions.md. */
  permission: string;
  input: z.ZodType<Input>;
  run(scope: CommandScope, input: Input): Promise<CommandResult<Value>>;
}

/** Defines a command. A command is the only way to change data. */
export function defineCommand<Input, Value>(command: Command<Input, Value>): Command<Input, Value> {
  return command;
}

export function ok<Value>(value: Value): CommandResult<Value> {
  return { ok: true, value };
}

export function refused(...errors: UserError[]): CommandResult<never> {
  return { ok: false, errors };
}

/** A refusal that returns the current record with the errors. */
export function refusedWith(current: unknown, ...errors: UserError[]): CommandResult<never> {
  return { ok: false, errors, current };
}

export interface ExecuteOptions {
  /** The Idempotency-Key of the request, a UUID made by the client. */
  idempotencyKey: string | null | undefined;
  /** The database to use. Tests give their own. */
  database?: Database;
}

// Carries a refusal out of the transaction, so that the transaction rolls back and nothing is saved.
class Refusal {
  constructor(readonly result: CommandResult<never>) {}
}

/**
 * Thrown inside a command when a later step refuses, such as the event of a second record in an effect.
 * executeCommand rolls the whole transaction back and returns the errors as the result of the command.
 */
export class RefusedError extends Error {
  constructor(readonly errors: UserError[]) {
    super(errors.map((error) => error.message).join(" "));
    this.name = "RefusedError";
  }
}

/**
 * Runs a command: checks the permission, then the input, then runs it in one transaction of the company with its stored answer.
 * The same key with the same input returns the first answer, with another input `CONFLICT` and `key_reused`.
 * A refused or failed command saves nothing, so the same key can be used again.
 * Cost: one transaction with an advisory lock, one read and one write of `idempotency_record`, besides the command itself.
 */
export async function executeCommand<Input, Value>(
  command: Command<Input, Value>,
  context: RequestContext,
  rawInput: unknown,
  options: ExecuteOptions,
): Promise<CommandResult<Value>> {
  const key = options.idempotencyKey;
  if (!key || !isUuid(key)) {
    throw new AppError("VALIDATION", `A change needs the header ${IDEMPOTENCY_KEY_HEADER} with a UUID.`);
  }
  if (!context.can(command.permission)) {
    throw new AppError("FORBIDDEN", `The permission ${command.permission} is missing.`);
  }

  const parsed = command.input.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map(toUserError) };
  }

  const actorId = `${context.actor.type}:${context.actor.id ?? ""}`;
  const requestHash = hashRequest(command.name, rawInput);
  // Two commands that lock the same rows in opposite orders, such as holding an order while its visit starts, can
  // deadlock. PostgreSQL then rolls one of them back, and that one runs once more, so the person gets the real answer
  // and not an internal error. Inside another transaction the outer one has failed too, so only it can start again.
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await runOnce(command, context, parsed.data, { actorId, requestHash, key, database: options.database });
    } catch (error) {
      if (attempt >= DEADLOCK_ATTEMPTS || !isDeadlock(error) || insideTransaction()) throw error;
    }
  }
}

/** How often a command runs when PostgreSQL ends it as a deadlock: the first time and once more. */
export const DEADLOCK_ATTEMPTS = 2;
const DEADLOCK_DETECTED = "40P01";

/** Did PostgreSQL end the transaction to break a deadlock? */
export function isDeadlock(error: unknown): boolean {
  const known = error as { code?: unknown; meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; code?: unknown } } } } | null;
  const cause = known?.meta?.driverAdapterError?.cause;
  return known?.code === DEADLOCK_DETECTED || cause?.originalCode === DEADLOCK_DETECTED || cause?.code === DEADLOCK_DETECTED;
}

async function runOnce<Input, Value>(
  command: Command<Input, Value>,
  context: RequestContext,
  input: Input,
  { actorId, requestHash, key, database }: { actorId: string; requestHash: string; key: string; database: ExecuteOptions["database"] },
): Promise<CommandResult<Value>> {
  try {
    return await withTenant(
      context.tenantId,
      async (tx) => {
        // A second request with the same key waits here until the first one has finished.
        await tx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${`${context.tenantId}|${actorId}|${key}`}, 0))`;

        const stored = await tx.idempotencyRecord.findUnique({
          where: { tenantId_actorId_key: { tenantId: context.tenantId, actorId, key } },
        });
        if (stored && stored.expiresAt > context.now) {
          if (stored.requestHash !== requestHash) {
            return refused({
              code: "CONFLICT",
              reason: "key_reused",
              message: "The idempotency key was used with another input.",
            });
          }
          return { ok: true, value: stored.response as Value };
        }
        if (stored) {
          await tx.idempotencyRecord.delete({ where: { id: stored.id } });
        }

        const result = await command.run({ ...context, tx }, input);
        if (!result.ok) throw new Refusal(result);

        // The answer is stored as JSON, so the first answer and every repeat are the same. A bigint, such as money in
        // cents, is stored as its digits, as the BigInt scalar sends it (#137).
        const value = JSON.parse(JSON.stringify(result.value ?? null, (_key, item: unknown) => (typeof item === "bigint" ? item.toString() : item))) as Value;
        await tx.idempotencyRecord.create({
          data: {
            id: newId(),
            tenantId: context.tenantId,
            key,
            actorId,
            requestHash,
            response: value as object,
            expiresAt: new Date(context.now.getTime() + IDEMPOTENCY_KEY_HOURS * 60 * 60 * 1000),
          },
        });
        return { ok: true, value };
      },
      { database },
    );
  } catch (error) {
    if (error instanceof Refusal) return error.result;
    if (error instanceof RefusedError) return { ok: false, errors: error.errors };
    throw error;
  }
}

function hashRequest(name: string, input: unknown): string {
  return createHash("sha256").update(name).update("\n").update(stableJson(input)).digest("hex");
}

// JSON with sorted keys, so the same input always gives the same hash. Money arrives as bigint: it counts as its digits.
// A time arrives as a Date, which has no own fields: it counts as its ISO text.
function stableJson(value: unknown): string {
  if (typeof value === "bigint") return JSON.stringify(value.toString());
  if (value instanceof Date) return JSON.stringify(Number.isNaN(value.getTime()) ? null : value.toISOString());
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** A Zod issue as a VALIDATION error of the API. A custom check may name its reason in `params.reason`. */
export function toUserError(issue: z.core.$ZodIssue): UserError {
  const missing = issue.code === "invalid_type" && issue.input === undefined;
  // A custom check names its own reason, such as `overlap` of opening hours.
  const own = issue.code === "custom" && typeof issue.params?.reason === "string" ? issue.params.reason : null;
  const reason = own ?? (missing ? "required" : issue.code === "too_big" ? "too_long" : "invalid");
  return {
    code: "VALIDATION",
    reason,
    message: issue.message,
    field: issue.path.map(String),
  };
}
