"use client";

import { useCallback, useMemo, useState } from "react";
import { z } from "zod";
import type { SubjectType, TaskInput } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import type { Outcome } from "@/ui/data/outcome";
import { Drawer } from "@/ui/drawer";
import { SelectField, TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { t } from "@/ui/messages";
import { Skeleton } from "@/ui/skeleton";
import { dueAtOf, dueInput, isDueValue, type Person, type TaskRow } from "./task-model";

/** Longest title, as TASK_TITLE_MAX of src/modules/tasks/commands.ts, which holds server code a page must not load. */
const TASK_TITLE_MAX = 200;

const schema = z.object({
  title: z.string().trim().min(1, t("errors.required")).max(TASK_TITLE_MAX, t("errors.tooLongMax", { max: TASK_TITLE_MAX })),
  assigneeId: z.string(),
  dueAt: z.string().refine(isDueValue, t("errors.invalid")),
});

type Values = z.infer<typeof schema>;

export interface TaskSaveRequest {
  id: string | null;
  version: number | null | undefined;
  input: TaskInput;
}

export interface TaskDrawerProps {
  /** The task to change, or null for a new one. */
  task: TaskRow | null;
  /** The record of a new task, on the page of that record. */
  subject?: { type: SubjectType; id: string } | null;
  /** Whom the task can be given to, the person first; null if every task of the person is their own; "loading". */
  people: Person[] | null | "loading";
  /** The membership of the person, whom a new task is for when the list of people is missing. */
  memberId: string;
  zone: string;
  /** Sends taskSave with the idempotency key of the attempt. */
  save: (request: TaskSaveRequest, key: string) => Promise<Outcome<unknown>>;
  onClose: () => void;
  onSaved: (task: TaskRow, created: boolean) => void;
}

function toValues(task: Pick<TaskRow, "title" | "assignee" | "dueAt"> | null, zone: string, me: string): Values {
  return { title: task?.title ?? "", assigneeId: task ? (task.assignee?.id ?? "") : me, dueAt: dueInput(task?.dueAt ?? null, zone) };
}

/** Makes or changes a task: its title, the person it is for and when it is due. */
export function TaskDrawer({ task, subject, people, memberId, zone, save, onClose, onSaved }: TaskDrawerProps) {
  const [dirty, setDirty] = useState(false);
  const list = people === "loading" ? null : people;
  // A new task is for the person who makes it, unless they choose another or no one.
  const me = list?.[0]?.id ?? memberId;
  const defaults = useMemo(() => toValues(task, zone, me), [task, zone, me]);
  const submit = useCallback(
    (values: Values, attempt: Attempt) =>
      save(
        {
          id: task?.id ?? null,
          version: task ? attempt.version : null,
          input: {
            title: values.title.trim(),
            // taskSave replaces every field, so a change sends the record back (#225).
            subject: task ? task.subject && { type: task.subject.type, id: task.subject.id } : (subject ?? null),
            // Without a list a new task is the person's own; with the range "own" the server makes it so anyway.
            assigneeId: list ? values.assigneeId || null : task ? (task.assignee?.id ?? null) : me,
            dueAt: dueAtOf(values.dueAt, zone),
          },
        },
        attempt.key,
      ),
    [save, task, subject, list, zone, me],
  );

  return (
    <Drawer open onClose={onClose} dirty={dirty} title={task ? t("tasks.editTitle") : t("tasks.newTitle")}>
      {people === "loading" ? (
        <Skeleton variant="text" />
      ) : (
        <Form
          id={`task-${task?.id ?? "new"}`}
          schema={schema}
          defaultValues={defaults}
          version={task?.version}
          submit={submit}
          toValues={(current) => toValues(current as TaskRow, zone, me)}
          onDirtyChange={setDirty}
          onSaved={(saved) => onSaved(saved as TaskRow, !task)}
          submitLabel={task ? t("common.save") : t("tasks.add")}
          secondaryActions={<Button onClick={onClose}>{t("common.cancel")}</Button>}
        >
          <TextField name="title" label={t("tasks.task")} required autoComplete="off" />
          {list ? (
            <SelectField
              name="assigneeId"
              label={t("tasks.for")}
              emptyLabel={t("tasks.noOne")}
              hint={t("tasks.noOneHint")}
              options={list.map((person, index) => ({ value: person.id, label: index === 0 ? t("tasks.me", { name: person.name }) : person.name }))}
            />
          ) : (
            <p className="text-text-muted">{t("tasks.forYou")}</p>
          )}
          <TextField name="dueAt" label={t("tasks.due")} type="datetime-local" hint={t("tasks.dueHint")} />
        </Form>
      )}
    </Drawer>
  );
}
