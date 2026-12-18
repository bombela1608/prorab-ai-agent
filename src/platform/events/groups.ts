import { errorReporter } from "@/platform/error-reporter";
import { errorFields, log } from "@/platform/log";
import type { EventHandler, HandlerOptions } from "./index";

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
  /** Every other event, and events without a handler. */
  default: 5,
} as const;

export type JobGroup = keyof typeof JOB_GROUP_LIMITS;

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
export function createJobGroups() {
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
    run(group: JobGroup, job: () => Promise<boolean>, onFinished?: () => void): Promise<boolean> {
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
          onFinished?.();
        });
      jobs.add(done);
      return done;
    },

    async idle() {
      while (jobs.size > 0) await Promise.all(jobs);
    },
  };
}
