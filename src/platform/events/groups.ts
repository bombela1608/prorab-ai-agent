import { errorReporter } from "@/platform/error-reporter";
import { errorFields, log } from "@/platform/log";
import type { DomainEvent, EventHandler, HandlerOptions } from "./index";
import { MINUTE_MS } from "@/platform/time/units";

/**
 * Handlers that may run at the same time in one worker, per group of jobs. Each group takes and runs its own events, so
 * a slow group never delays another. See PILOT-B1 in docs/milestones/pilot/backend.md.
 */
export const JOB_GROUP_LIMITS = {
  /** Answers of a language model. They wait for the provider, not for this process. */
  ai: 10,
  /** Reading and splitting documents. One at a time, because it uses the processor and the embeddings container. */
  knowledge: 1,
  /** Emails and SMS. */
  send: 5,
  /** Imports of records (PILOT-B9). One at a time: an import of 10,000 rows keeps one database connection busy. */
  import: 1,
  /** Every other event, and events without a handler. */
  default: 5,
} as const;

export type JobGroup = keyof typeof JOB_GROUP_LIMITS;

/**
 * Limits of a group across all workers together, where the per-worker limit is not enough: documents are read against
 * one embeddings container, so two workers must not read two at once (#107). A worker takes such a job only while fewer
 * run anywhere.
 */
export const JOB_GROUP_SHARED_LIMITS: Partial<Record<JobGroup, number>> = { knowledge: 1 };

/**
 * Longest run of the handlers of one event, per group. A handler that hangs, such as on a dead socket, ends with
 * HandlerTimeoutError when its time is over: its place is free again and the event is tried again later. Its promise
 * cannot be stopped, so its work may still finish; handlers accept an event twice.
 */
export const JOB_GROUP_TIME_LIMITS_MS: Record<JobGroup, number> = {
  /** An answer of AI has 30 seconds and 6 steps; the rest is room for saving it. */
  ai: 2 * MINUTE_MS,
  /**
   * The longest: reading a file takes up to 2 minutes, 1,000 passages take about 8 minutes in the embedding container,
   * and its repeats wait about 5 minutes.
   */
  knowledge: 30 * MINUTE_MS,
  /** One email or SMTP message with its attachment. */
  send: 2 * MINUTE_MS,
  /** 10,000 rows take less than 5 minutes (PILOT-B9, done when 1); the rest is room for a slow database. */
  import: 15 * MINUTE_MS,
  default: 5 * MINUTE_MS,
};

/** The handlers of an event ran longer than the time limit of their group. The message names no data of the event. */
export class HandlerTimeoutError extends Error {
  constructor(group: JobGroup, ms: number) {
    super(`The handlers of a job of the group ${group} ran longer than ${ms} ms.`);
    this.name = "HandlerTimeoutError";
  }
}

const GROUPS = Object.keys(JOB_GROUP_LIMITS) as JobGroup[];

const DEFAULT_GROUP: JobGroup = "default";

/** Thrown when two handlers of one event type name different groups. A defect. */
export class JobGroupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JobGroupError";
  }
}

/**
 * The handlers of an event bus and the jobs that run now, per group. Both adapters use it, so the limits work the same.
 * A job is all handlers of one event.
 */
export function createJobGroups(timeLimitsMs: Partial<Record<JobGroup, number>> = {}) {
  const handlers = new Map<string, EventHandler[]>();
  const groupOfType = new Map<string, JobGroup>();
  const running = new Map<JobGroup, number>(GROUPS.map((group) => [group, 0]));
  const jobs = new Set<Promise<boolean>>();

  return {
    groups: GROUPS,

    on(type: string, handler: EventHandler, options: HandlerOptions = {}) {
      const group = options.group ?? DEFAULT_GROUP;
      const known = groupOfType.get(type);
      if (known && known !== group) throw new JobGroupError(`The event type ${type} is in the group ${known}, not ${group}.`);
      groupOfType.set(type, group);
      handlers.set(type, [...(handlers.get(type) ?? []), handler]);
    },

    handlersOf: (type: string) => handlers.get(type) ?? [],

    /**
     * Runs all handlers of the event, one after the other, within the time limit of its group. Rejects with the error of
     * a handler, or with HandlerTimeoutError.
     */
    async runHandlers(event: DomainEvent): Promise<void> {
      const group = groupOfType.get(event.type) ?? DEFAULT_GROUP;
      const limit = timeLimitsMs[group] ?? JOB_GROUP_TIME_LIMITS_MS[group];
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new HandlerTimeoutError(group, limit)), limit);
      });
      const handlersOfEvent = async () => {
        for (const handler of handlers.get(event.type) ?? []) await handler(event);
      };
      try {
        await Promise.race([handlersOfEvent(), timeout]);
      } finally {
        clearTimeout(timer);
      }
    },

    groupOf: (type: string) => groupOfType.get(type) ?? DEFAULT_GROUP,

    /** The event types of a group. For the default group: the types of all other groups, which it leaves out. */
    typesOf(group: JobGroup): { only: string[] } | { except: string[] } {
      const types = (wanted: (g: JobGroup) => boolean) => [...groupOfType].filter(([, g]) => wanted(g)).map(([type]) => type);
      return group === DEFAULT_GROUP ? { except: types((g) => g !== DEFAULT_GROUP) } : { only: types((g) => g === group) };
    },

    /** Places of the group that no job uses now. */
    free: (group: JobGroup) => JOB_GROUP_LIMITS[group] - running.get(group)!,

    /**
     * Runs a job in a place of its group and calls `onFinished` after it. The job settles its own result; an error
     * that escapes it, such as a lost database connection, is logged and reported. Returns true if the job succeeded.
     */
    run(group: JobGroup, job: () => Promise<boolean>, onFinished?: (group: JobGroup) => void): Promise<boolean> {
      running.set(group, running.get(group)! + 1);
      const done = job()
        .catch((error: unknown) => {
          log.error("Event job failed", { group, ...errorFields(error) });
          errorReporter().report(error);
          return false;
        })
        .finally(() => {
          running.set(group, running.get(group)! - 1);
          jobs.delete(done);
          onFinished?.(group);
        });
      jobs.add(done);
      return done;
    },

    async idle() {
      while (jobs.size > 0) await Promise.all(jobs);
    },
  };
}
