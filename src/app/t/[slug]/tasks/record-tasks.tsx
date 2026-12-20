"use client";

import { useCallback, useState } from "react";
import type { RecordTasksQuery, SubjectType } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { useCan, useReadOnly, useShell } from "@/ui/data/shell";
import { t } from "@/ui/messages";
import { useToast } from "@/ui/toast";
import { useTaskActions, useTaskPeople, useTaskRows } from "./task-actions";
import { TaskDrawer } from "./task-drawer";
import { TaskList } from "./task-list";
import type { TaskRow } from "./task-model";

/**
 * The open tasks of a lead, customer, order or invoice, and "New task" for this record. The page loads them with
 * `RecordTasks` for a person with task.read. On this page the record is readable, so every task shows it.
 */
export function RecordTasks({
  slug,
  subject,
  initial,
  zone,
  now,
  startNew = false,
}: {
  slug: string;
  subject: { type: SubjectType; id: string };
  initial: RecordTasksQuery["tasks"];
  zone: string;
  now: number;
  /** Opens the form of a new task at once, as "Add task" of the block Follow up asks (PILOT-F7.D18). */
  startNew?: boolean;
}) {
  const { memberId } = useShell();
  const readOnly = useReadOnly();
  const canManage = useCan("task.manage") && !readOnly;
  const toast = useToast();
  const fits = useCallback((task: TaskRow) => task.doneAt === null, []);
  const { rows, upsert, hide } = useTaskRows(initial.nodes, fits);
  const { finish, reopen, save } = useTaskActions({ upsert, hide });
  const [editing, setEditing] = useState<TaskRow | "new" | null>(startNew && canManage ? "new" : null);
  const people = useTaskPeople(editing !== null);

  return (
    <div className="flex flex-col gap-3">
      <TaskList
        slug={slug}
        rows={rows}
        zone={zone}
        now={now}
        showAbout={false}
        canManage={canManage}
        onFinish={finish}
        onReopen={(task) => void reopen(task)}
        onEdit={setEditing}
        empty={<p className="p-3 text-text-muted">{t("tasks.noneHere")}</p>}
      />
      {canManage && (
        <div>
          <Button onClick={() => setEditing("new")}>{t("tasks.new")}</Button>
        </div>
      )}
      {editing && (
        <TaskDrawer
          task={editing === "new" ? null : editing}
          subject={subject}
          people={people}
          memberId={memberId}
          zone={zone}
          save={save}
          onClose={() => setEditing(null)}
          onSaved={(task, created) => {
            setEditing(null);
            upsert(task);
            toast({ tone: "success", message: t(created ? "tasks.added" : "tasks.saved", { title: task.title }) });
          }}
        />
      )}
    </div>
  );
}
