import type { GraphQLFieldResolver } from "graphql";
import { ATTACHMENT_SUBJECTS, isAttachmentSubject } from "@/modules/files/subjects";
import { TASK_TITLE_MAX } from "@/modules/tasks/commands";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { newId } from "@/platform/ids";
import type { MockRecord, Store } from "./store";
import { DAY_MS, HOUR_MS } from "@/platform/time/units";
import { t } from "@/ui/messages";

// The mock of the tasks of PILOT-B10, for the page of tasks and the tasks of records of PILOT-F9. It keeps what the pages
// show: a person sees their own tasks; with the range "all" also those of others whose record they may read; a task
// without a person is seen by those who may read its record. A person with the range "own" makes tasks for themselves
// only. `done: true` in taskSave is refused, finishing twice changes nothing, an old version is refused.
// Not kept: the ranges of the records themselves (any record of a type the person may read counts as readable), and the
// notice task_assigned.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

export interface TaskDeps {
  storeOf: (tenantId: string) => Store;
  connection: (typename: string, records: MockRecord[], args: Args) => unknown;
  /** True if the range of the permission is "own" for the person. */
  ownOnly: (context: GraphQLContext, permission: string) => boolean;
  /** The active member with this id, as a Membership, or null. */
  memberOf: (context: GraphQLContext, id: string) => MockRecord | null;
  /** The person who changes, as an Actor. */
  actorOf: (context: GraphQLContext) => { type: string; id: string; name: string };
}

/** The type of the record in the store and the label of the record, by subject type. */
const RECORDS: Record<string, { typename: string; label: (record: MockRecord) => string }> = {
  CUSTOMER: { typename: "Customer", label: (record) => String(record.displayName ?? "") },
  LEAD: { typename: "Lead", label: (record) => String(record.contactName ?? record.contactPhone ?? record.contactEmail ?? "") },
  SALES_ORDER: { typename: "SalesOrder", label: (record) => String(record.number ?? "") },
  APPOINTMENT: { typename: "Appointment", label: () => "" },
  INVOICE: { typename: "Invoice", label: (record) => String(record.number ?? "") },
};

const error = (code: string, reason: string | null, message: string, field: string[] | null) => ({ __typename: "UserError", code, reason, message, field, details: null });

interface Seed {
  title: string;
  subject: { type: string; record: MockRecord | undefined } | null;
  assignee: { id: string; name: string } | null;
  dueInMs: number | null;
  done?: boolean;
}

function seedTask(seed: Seed, index: number): MockRecord | null {
  if (seed.subject && !seed.subject.record) return null;
  const now = Date.now();
  const at = new Date(now - (index + 1) * DAY_MS).toISOString();
  const record = seed.subject?.record;
  return {
    __typename: "Task",
    id: newId(),
    createdAt: at,
    updatedAt: at,
    version: 1,
    title: seed.title,
    subject: seed.subject && record ? { type: seed.subject.type, id: record.id } : null,
    assignee: seed.assignee && { __typename: "Membership", ...seed.assignee },
    dueAt: seed.dueInMs === null ? null : new Date(now + seed.dueInMs).toISOString(),
    doneAt: seed.done ? new Date(now - HOUR_MS).toISOString() : null,
    createdBy: { __typename: "Actor", type: "MEMBER", id: seed.assignee?.id ?? null, name: seed.assignee?.name ?? t("timeline.actor.system") },
  };
}

/**
 * The example tasks of alpha, as in the wireframe: a late one and one for tomorrow for the owner, one for another
 * member, one for no one on a customer, and one finished.
 */
export function taskRecords(records: { Lead?: MockRecord[]; Customer?: MockRecord[]; SalesOrder?: MockRecord[] }, owner: { id: string; name: string }, other: { id: string; name: string } | null): Record<string, MockRecord[]> {
  const lead = records.Lead?.find((entry) => entry.contactName === "J. Stone") ?? records.Lead?.[0];
  const seeds: Seed[] = [
    { title: "Decide about the late cancelling", subject: { type: "SALES_ORDER", record: records.SalesOrder?.[0] }, assignee: owner, dueInMs: -2 * HOUR_MS },
    { title: "Call back about the price", subject: { type: "LEAD", record: lead }, assignee: owner, dueInMs: DAY_MS },
    { title: "Give back $50.00", subject: { type: "SALES_ORDER", record: records.SalesOrder?.[1] }, assignee: other, dueInMs: 3 * DAY_MS },
    { title: "Send the photos of the work", subject: { type: "CUSTOMER", record: records.Customer?.[1] }, assignee: null, dueInMs: null },
    { title: "Order filters for the van", subject: null, assignee: owner, dueInMs: -DAY_MS, done: true },
  ];
  return { Task: seeds.map(seedTask).filter((task): task is MockRecord => task !== null) };
}

/**
 * More tasks of the demo company (PILOT-B11): for the owner and for the specialist, so both task lists are full. Only
 * the demo company has them.
 */
export function demoTaskRecords(records: { Customer?: MockRecord[]; SalesOrder?: MockRecord[] }, owner: { id: string; name: string }, specialist: { id: string; name: string } | null): Record<string, MockRecord[]> {
  const seeds: Seed[] = [
    { title: "Review the quote for the dental office", subject: { type: "CUSTOMER", record: records.Customer?.[3] }, assignee: owner, dueInMs: DAY_MS },
    { title: "Meet the new supplier of water heaters", subject: null, assignee: owner, dueInMs: 4 * DAY_MS },
    { title: "Take the spare thermostat to the van", subject: null, assignee: specialist, dueInMs: 2 * HOUR_MS },
    { title: "Send photos of the leak to the office", subject: { type: "CUSTOMER", record: records.Customer?.[4] }, assignee: specialist, dueInMs: 8 * HOUR_MS },
    { title: "Check the pressure valve again", subject: { type: "SALES_ORDER", record: records.SalesOrder?.[2] }, assignee: specialist, dueInMs: DAY_MS },
    { title: "Fill in the time sheet of last week", subject: null, assignee: specialist, dueInMs: -DAY_MS },
    { title: "Pick up the new drain camera", subject: null, assignee: specialist, dueInMs: -2 * DAY_MS, done: true },
  ];
  return { Task: seeds.map(seedTask).filter((task): task is MockRecord => task !== null) };
}

export function taskResolvers(deps: TaskDeps) {
  /** The record of a subject as the person may read it, or null. */
  function readable(context: GraphQLContext, store: Store, subject: { type: string; id: string }): MockRecord | null {
    if (!isAttachmentSubject(subject.type) || !context.session?.can(ATTACHMENT_SUBJECTS[subject.type].read)) return null;
    return store.get(RECORDS[subject.type].typename, subject.id);
  }

  /** Whether the person sees the task, as readTasks of PILOT-B10 decides. */
  function sees(context: GraphQLContext, store: Store, task: MockRecord): boolean {
    const me = context.session?.actor.id;
    const assignee = task.assignee as { id: string } | null;
    const subject = task.subject as { type: string; id: string } | null;
    if (assignee?.id === me) return true;
    const all = !deps.ownOnly(context, "task.read");
    const recordOk = subject ? readable(context, store, subject) !== null : true;
    if (assignee) return all && recordOk;
    return subject ? recordOk : all;
  }

  /** The task in the shape of the schema: the subject with its label, or null if the person may not read the record. */
  function view(context: GraphQLContext, store: Store, task: MockRecord): MockRecord {
    const subject = task.subject as { type: string; id: string } | null;
    const record = subject && readable(context, store, subject);
    return { ...task, subject: subject && record ? { __typename: "Subject", ...subject, label: RECORDS[subject.type].label(record) } : null };
  }

  const payload = (context: GraphQLContext, store: Store, task: MockRecord | null, errors: unknown[] = []) => ({ task: task && view(context, store, task), errors });

  function target(context: GraphQLContext, store: Store, args: Args): { task: MockRecord | null; refusal: unknown[] | null } {
    const task = store.get("Task", String(args.id));
    if (!task || !sees(context, store, task)) return { task: null, refusal: [error("NOT_FOUND", null, "No task has this id.", ["id"])] };
    if (typeof args.version === "number" && args.version !== task.version) {
      return { task, refusal: [error("CONFLICT", "version_old", "The task was changed in the meantime.", null)] };
    }
    return { task, refusal: null };
  }

  const Query: Record<string, Resolver> = {
    tasks: (_parent, args, context) => {
      const session = allowed(context, "task.read");
      const store = deps.storeOf(session.tenantId);
      const subject = args.subject as { type: string; id: string } | null | undefined;
      const rows = store
        .all("Task")
        .filter((task) => sees(context, store, task))
        .filter((task) => args.assigneeId == null || (task.assignee as { id: string } | null)?.id === args.assigneeId)
        .filter((task) => !subject || ((task.subject as { type: string; id: string } | null)?.type === subject.type && (task.subject as { id: string }).id === subject.id))
        .filter((task) => args.done == null || Boolean(task.doneAt) === args.done)
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || b.id.localeCompare(a.id))
        .map((task) => view(context, store, task));
      return { ...(deps.connection("TaskConnection", rows, args) as object), totalCount: null };
    },
  };

  const Mutation: Record<string, Resolver> = {
    taskSave: (_parent, args, context) => {
      const session = allowed(context, "task.manage");
      const store = deps.storeOf(session.tenantId);
      const input = args.input as { subject?: { type: string; id: string } | null; title: string; assigneeId?: string | null; dueAt?: string | Date | null; done?: boolean | null };
      const title = String(input.title ?? "").trim();
      const errors = [];
      if (title === "") errors.push(error("VALIDATION", "required", "Enter a title.", ["input", "title"]));
      if (title.length > TASK_TITLE_MAX) errors.push(error("VALIDATION", "too_long", `The title has more than ${TASK_TITLE_MAX} characters.`, ["input", "title"]));
      if (input.done === true) errors.push(error("VALIDATION", "use_complete", "Finish a task with taskComplete.", ["input", "done"]));
      if (errors.length > 0) return payload(context, store, null, errors);

      const current = args.id ? target(context, store, args) : { task: null, refusal: null };
      if (current.refusal) return payload(context, store, current.task, current.refusal);
      if (input.subject && !readable(context, store, input.subject)) {
        return payload(context, store, null, [error("NOT_FOUND", null, "No record has this id.", ["input", "subject", "id"])]);
      }
      let assignee: MockRecord | null = null;
      if (deps.ownOnly(context, "task.manage")) {
        assignee = deps.memberOf(context, String(session.actor.id));
      } else if (input.assigneeId) {
        assignee = deps.memberOf(context, input.assigneeId);
        if (!assignee) return payload(context, store, null, [error("VALIDATION", "invalid", "The person is not an active member.", ["input", "assigneeId"])]);
      }
      const now = new Date().toISOString();
      const dueAt = input.dueAt ? new Date(input.dueAt).toISOString() : null;
      const fields = {
        title,
        subject: input.subject ? { type: input.subject.type, id: input.subject.id } : null,
        assignee: assignee && { __typename: "Membership", id: assignee.id, name: assignee.name },
        dueAt,
        updatedAt: now,
      };
      if (current.task) {
        Object.assign(current.task, fields, input.done === false ? { doneAt: null } : {}, { version: Number(current.task.version) + 1 });
        return payload(context, store, current.task);
      }
      const task = store.put({ __typename: "Task", id: newId(), createdAt: now, version: 1, doneAt: null, createdBy: { __typename: "Actor", ...deps.actorOf(context) }, ...fields });
      return payload(context, store, task);
    },
    taskComplete: (_parent, args, context) => {
      const session = allowed(context, "task.manage");
      const store = deps.storeOf(session.tenantId);
      const { task, refusal } = target(context, store, args);
      if (refusal) return payload(context, store, task, refusal);
      if (task && !task.doneAt) Object.assign(task, { doneAt: new Date().toISOString(), updatedAt: new Date().toISOString(), version: Number(task.version) + 1 });
      return payload(context, store, task);
    },
  };

  return { Query, Mutation };
}
