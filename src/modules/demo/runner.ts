import { visitorContext } from "@/modules/conversations/visitor";
import { linkContext } from "@/modules/quotes/portal";
import { staffAccess, staffContext } from "@/modules/team/access";
import { executeCommand, type Command } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import type { EventBus } from "@/platform/events";
import { newId } from "@/platform/ids";
import type { StaffAccess } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { fireDueTimers, TIMER_BATCH } from "@/platform/transitions/timers";

// Runs the steps of the demo script in one copy, one after another, each at its time in the past (PILOT-B11). Every
// change goes through a command with the context that a request of this person would have, the timers of the copy fire
// as the time moves on, and the event handlers of the copy run after each step. So the copy is the result of the rules.

/** Thrown when a step of the script is refused. The script is wrong or a rule changed: the copy is not finished. */
export class DemoStepError extends Error {
  constructor(command: string, errors: unknown) {
    super(`The demo step ${command} was refused: ${JSON.stringify(errors, (_key, value: unknown) => (typeof value === "bigint" ? value.toString() : value))}`);
    this.name = "DemoStepError";
  }
}

/** Who does a step: a member by the id of their login, a visitor of the chat, or a customer with the link of a quote. */
export type Actor = { member: string } | "visitor" | "customer";

export class DemoRun {
  /** The time of the current step. */
  time: Date;
  private readonly access = new Map<string, StaffAccess>();

  constructor(
    readonly tenantId: string,
    private readonly bus: EventBus,
    start: Date,
    /** The real time of the build. No step may lie after it. */
    private readonly end: Date,
  ) {
    this.time = start;
  }

  /**
   * Moves the clock of the copy to the time of the next step. The due timers of the copy fire first, at this time, as
   * the worker would have fired them. A time before the current one is a defect of the script.
   */
  async at(time: Date): Promise<void> {
    if (time < this.time) throw new Error(`A demo step goes back in time: ${time.toISOString()} before ${this.time.toISOString()}.`);
    if (time > this.end) throw new Error(`A demo step lies in the future: ${time.toISOString()}.`);
    this.time = time;
    while ((await fireDueTimers(time, { tenantId: this.tenantId })) >= TIMER_BATCH);
  }

  /**
   * Runs a command as the actor at the current time and returns its value. A refusal throws DemoStepError. The input may
   * carry fields that a command made by a factory does not name in its type, such as the reason of orderCancel; the
   * command checks it.
   */
  async run<Input, Value>(actor: Actor, command: Command<Input, Value>, input: Input & Record<string, unknown>): Promise<Value> {
    const context = await this.contextOf(actor);
    const result = await executeCommand(command, context, input, { idempotencyKey: newId() });
    if (!result.ok) throw new DemoStepError(command.name, result.errors);
    await this.settle();
    return result.value;
  }

  /** Reads the copy, such as the id of the invoice that finishing a visit made. Reading changes nothing. */
  read<T>(query: (tx: Transaction) => Promise<T>): Promise<T> {
    return withTenant(this.tenantId, query);
  }

  /** Runs the handlers of the waiting events of the copy until none is left. A handler that fails is left to the worker. */
  async settle(): Promise<void> {
    while ((await this.bus.deliver(new Date(), { tenantId: this.tenantId })) > 0);
  }

  private async contextOf(actor: Actor): Promise<RequestContext> {
    const requestId = newId();
    if (actor === "visitor") return visitorContext(this.tenantId, requestId, this.time);
    if (actor === "customer") return linkContext(this.tenantId, requestId, this.time);
    let access = this.access.get(actor.member);
    if (!access) {
      const found = await staffAccess(this.tenantId, actor.member, this.time);
      if (!found) throw new Error(`The demo login ${actor.member} is not a member of the copy.`);
      access = found;
      this.access.set(actor.member, access);
    }
    return { ...staffContext(this.tenantId, access, requestId, null), now: this.time };
  }
}
