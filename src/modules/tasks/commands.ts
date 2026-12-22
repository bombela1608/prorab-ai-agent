import { z } from "zod";
import { leadActive } from "@/modules/crm/last-activity";
import { isAttachmentSubject, subjectLabel } from "@/modules/files/subjects";
import { notify } from "@/modules/notifications";
import { defineCommand, ok, refused, refusedWith, type CommandResult, type CommandScope } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import type { UserError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { t, type MessageKey } from "@/ui/messages";
import { visibleTask, type TaskRow } from "./queries";

// Changes of tasks (PILOT-B10). Each command returns the id of its task; the resolver reads it after the change.

/** Longest title of a task, so it fits on one line of the task list. */
export const TASK_TITLE_MAX = 200;

const id = z.uuid();
const version = z.number().int().nullish();

const notFound: UserError = { code: "NOT_FOUND", message: "No task has this id.", field: ["id"] };
const invalid = (field: string[], message: string, reason = "invalid"): UserError => ({ code: "VALIDATION", reason, message, field });

/** The table of a record of a task: the records that files can be attached to. */
const tableOf = (type: string) => type.toLowerCase();

/** Tells the person of a task that it was given to them. notify leaves out the person who gave it. */
async function tellAssignee(tx: Transaction, context: RequestContext, task: { id: string; title: string; assigneeMembershipId: string | null; version: number }) {
  if (!task.assigneeMembershipId) return;
  await notify(tx, context, {
    topic: "task_assigned",
    subject: { type: "task", id: task.id, label: task.title },
    // The version makes each handing over its own cause: giving the task back later tells the person again.
    cause: `${task.id}:${task.version}`,
    values: { title: task.title },
    to: [task.assigneeMembershipId],
  });
}

const taskInput = z.object({
  subject: z.object({ type: z.string(), id }).nullish(),
  title: z.string(),
  assigneeId: id.nullish(),
  dueAt: z.date().nullish(),
  done: z.boolean().nullish(),
  subjectClear: z.boolean().nullish(),
});

/**
 * Makes or changes a task. A person with the range "own" makes tasks for themselves only. The record must be one the
 * person may read. `done: false` opens a finished task again; `done: true` is refused, because taskComplete finishes
 * a task. A task given to another member tells them with task_assigned.
 * When a task is changed, a `subject` that is left out or null keeps the record of the task, which its person may not
 * be able to read (issue #225); `subjectClear: true` takes the record away.
 */
export const saveTask = defineCommand({
  name: "task.save",
  permission: "task.manage",
  input: z.object({ id: id.nullish(), input: taskInput, version }),
  async run(scope, { id: taskId, input, version: seenVersion }): Promise<CommandResult<{ id: string }>> {
    const { tx, now } = scope;
    const title = input.title.trim();
    const errors: UserError[] = [];
    if (title === "") errors.push(invalid(["input", "title"], "Enter a title.", "required"));
    if (title.length > TASK_TITLE_MAX) errors.push(invalid(["input", "title"], `The title has more than ${TASK_TITLE_MAX} characters.`, "too_long"));
    if (input.done === true) errors.push(invalid(["input", "done"], "Finish a task with taskComplete.", "use_complete"));
    if (input.subject && input.subjectClear) errors.push(invalid(["input", "subjectClear"], "Send a record or clear it, not both.", "conflicting"));
    if (errors.length > 0) return refused(...errors);

    const current = taskId ? await visibleTask(tx, scope, taskId) : null;
    if (taskId && !current) return refused(notFound);
    if (current && seenVersion != null && seenVersion !== current.version) {
      return refusedWith({ id: current.id }, { code: "CONFLICT", reason: "version_old", message: "The task was changed in the meantime." });
    }

    // The record the task already has is not checked again: its person may not read it, and it stays as it is.
    const same = current && input.subject && current.subjectType === tableOf(input.subject.type) && current.subjectId === input.subject.id;
    if (input.subject && !same) {
      const type = input.subject.type;
      const label = isAttachmentSubject(type) ? await subjectLabel(tx, scope, type, input.subject.id, "read") : null;
      if (label === null) return refused({ code: "NOT_FOUND", message: "No record has this id.", field: ["input", "subject", "id"] });
    }

    // With the range "own" the task stays the person's own, so it stays visible to them.
    const filter = scopeFilter(scope, "task.manage");
    let assignee = input.assigneeId ?? null;
    if (filter.scope === "OWN") {
      assignee = filter.membershipId;
    } else if (assignee && (await tx.membership.count({ where: { id: assignee, status: "active" } })) === 0) {
      return refused(invalid(["input", "assigneeId"], "The person is not an active member."));
    }

    const keep = current && !input.subject && !input.subjectClear;
    const data = {
      title,
      subjectType: keep ? current.subjectType : input.subject ? tableOf(input.subject.type) : null,
      subjectId: keep ? current.subjectId : (input.subject?.id ?? null),
      assigneeMembershipId: assignee,
      dueAt: input.dueAt ?? null,
      updatedAt: now,
    };
    let saved: TaskRow;
    if (current) {
      saved = await tx.task.update({
        where: { id: current.id },
        data: { ...data, ...(input.done === false ? { doneAt: null } : {}), version: { increment: 1 } },
      });
    } else {
      const actor = scope.actor;
      saved = await tx.task.create({ data: { ...data, id: newId(), tenantId: scope.tenantId, createdByType: actor.type, createdById: actor.id, createdAt: now } });
      // A new task on a lead is a follow-up: the lead leaves the block Follow up of the dashboard (#562).
      if (saved.subjectType === "lead" && saved.subjectId) await leadActive(tx, saved.subjectId, now);
    }
    if (saved.assigneeMembershipId && saved.assigneeMembershipId !== current?.assigneeMembershipId) await tellAssignee(tx, scope, saved);
    return ok({ id: saved.id });
  },
});

/** Finishes a task. Finishing it again changes nothing. */
export const completeTask = defineCommand({
  name: "task.complete",
  permission: "task.manage",
  input: z.object({ id, version }),
  async run(scope, { id: taskId, version: seenVersion }): Promise<CommandResult<{ id: string }>> {
    const current = await visibleTask(scope.tx, scope, taskId);
    if (!current) return refused(notFound);
    if (seenVersion != null && seenVersion !== current.version) {
      return refusedWith({ id: current.id }, { code: "CONFLICT", reason: "version_old", message: "The task was changed in the meantime." });
    }
    if (!current.doneAt) {
      await scope.tx.task.update({ where: { id: current.id }, data: { doneAt: scope.now, updatedAt: scope.now, version: { increment: 1 } } });
      if (current.subjectType === "lead" && current.subjectId) await leadActive(scope.tx, current.subjectId, scope.now);
    }
    return ok({ id: current.id });
  },
});

export interface SystemTask {
  /** What caused the task, such as the id of an event. The same cause gives one task. */
  cause: string;
  /** The title from the message files. */
  title: { key: MessageKey; values?: Record<string, string | number> };
  /** The table and id of the record, if the task has one. */
  subject?: { type: string; id: string } | null;
  assigneeId?: string | null;
  dueAt?: Date | null;
}

/**
 * Makes a task of the system once for its cause, and tells its person. Returns the id of the task, or null if the
 * cause already made one. The title is in the language of the company; the message files have English only for now.
 * Called inside a command or event handler of the company, which checked the record and the person.
 */
export async function makeSystemTask(scope: CommandScope, task: SystemTask): Promise<string | null> {
  const id = newId();
  const title = t(task.title.key, task.title.values);
  const { count } = await scope.tx.task.createMany({
    data: [
      {
        id,
        tenantId: scope.tenantId,
        title,
        subjectType: task.subject?.type ?? null,
        subjectId: task.subject?.id ?? null,
        assigneeMembershipId: task.assigneeId ?? null,
        dueAt: task.dueAt ?? null,
        createdByType: "system",
        createdById: null,
        dedupKey: task.cause,
        createdAt: scope.now,
        updatedAt: scope.now,
      },
    ],
    skipDuplicates: true,
  });
  if (count === 0) return null;
  await tellAssignee(scope.tx, { ...scope, actor: { type: "system", id: null } }, { id, title, assigneeMembershipId: task.assigneeId ?? null, version: 1 });
  return id;
}
