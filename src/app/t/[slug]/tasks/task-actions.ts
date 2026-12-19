"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useClient } from "urql";
import { TaskCompleteDocument, TaskEmployeesDocument, TaskMeDocument, TaskMembersDocument, TaskSaveDocument } from "@/generated/graphql/staff";
import { goToSignIn, newKey, useRunChange } from "@/ui/data/client";
import { describeFailure, type Outcome } from "@/ui/data/outcome";
import { useCan } from "@/ui/data/shell";
import { t } from "@/ui/messages";
import { useToast } from "@/ui/toast";
import type { TaskSaveRequest } from "./task-drawer";
import { peopleOf, taskInput, type Person, type TaskRow } from "./task-model";

// Finishing, opening again and saving tasks (PILOT-F9), shared by the page of tasks and the tasks of records.

/** How long finishing can be undone, in ms. The story asks for 5 seconds. */
export const UNDO_MS = 5000;

/**
 * The tasks of a list with the changes made on this page: a saved task in its place, a new one on top, a finished
 * one hidden. `fits` leaves out tasks that no longer belong to the view, such as a finished task in an open view.
 */
export function useTaskRows(nodes: readonly TaskRow[], fits: (task: TaskRow) => boolean) {
  const [saved, setSaved] = useState<TaskRow[]>([]);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const rows = useMemo(() => {
    const byId = new Map(saved.map((task) => [task.id, task]));
    const added = saved.filter((task) => !nodes.some((node) => node.id === task.id));
    return [...added, ...nodes.map((node) => byId.get(node.id) ?? node)].filter((task) => !hidden.has(task.id) && fits(task));
  }, [nodes, saved, hidden, fits]);
  const upsert = useCallback((task: TaskRow) => setSaved((current) => [task, ...current.filter((entry) => entry.id !== task.id)]), []);
  const hide = useCallback((id: string, on: boolean) => setHidden((current) => {
    const next = new Set(current);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  }), []);
  return { rows, upsert, hide };
}

/**
 * Finishing and opening again. A finished task leaves the list at once and the message offers "Undo" for UNDO_MS; the
 * finish is sent when that time is over, or when the page closes before. So "Undo" never needs taskSave, which would
 * have to send the record back (#225).
 */
export function useTaskActions({ upsert, hide }: { upsert: (task: TaskRow) => void; hide: (id: string, on: boolean) => void }) {
  const run = useRunChange();
  const toast = useToast();
  const waiting = useRef(new Map<string, { task: TaskRow; timer: number }>());

  const failed = useCallback(
    (outcome: Exclude<Outcome<unknown>, { kind: "ok" }>) => {
      const failure = describeFailure(outcome);
      if (failure.kind === "signIn") return goToSignIn();
      toast({ tone: "danger", message: failure.kind === "message" ? failure.text : t("errors.conflictTitle") });
      // A refusal may carry the task as it is now, such as after a change by someone else.
      if (outcome.kind === "refused" && outcome.current) upsert(outcome.current as TaskRow);
    },
    [toast, upsert],
  );

  const send = useCallback(
    async (task: TaskRow) => {
      waiting.current.delete(task.id);
      const outcome = await run(TaskCompleteDocument, { id: task.id, version: task.version }, "taskComplete", newKey());
      if (outcome.kind === "ok") return upsert(outcome.value as TaskRow);
      hide(task.id, false);
      failed(outcome);
    },
    [run, upsert, hide, failed],
  );

  // Leaving the page sends the finishes that wait, so none is lost by going to another page. The latest `send` is read
  // through a ref, so a new render never sends them before their undo time is over.
  const sendLatest = useRef(send);
  useEffect(() => {
    sendLatest.current = send;
  }, [send]);
  useEffect(() => {
    const pending = waiting.current;
    return () => {
      for (const { task, timer } of pending.values()) {
        window.clearTimeout(timer);
        void sendLatest.current(task);
      }
    };
  }, []);

  const finish = useCallback(
    (task: TaskRow) => {
      hide(task.id, true);
      const timer = window.setTimeout(() => void send(task), UNDO_MS);
      waiting.current.set(task.id, { task, timer });
      toast({
        message: t("tasks.finished", { title: task.title }),
        ms: UNDO_MS,
        undo: () => {
          const entry = waiting.current.get(task.id);
          if (!entry) return;
          window.clearTimeout(entry.timer);
          waiting.current.delete(task.id);
          hide(task.id, false);
        },
      });
    },
    [hide, send, toast],
  );

  const reopen = useCallback(
    async (task: TaskRow) => {
      const outcome = await run(TaskSaveDocument, { id: task.id, version: task.version, input: taskInput(task, { done: false }) }, "taskSave", newKey());
      if (outcome.kind !== "ok") return failed(outcome);
      upsert(outcome.value as TaskRow);
      toast({ message: t("tasks.reopened", { title: task.title }) });
    },
    [run, upsert, failed, toast],
  );

  const save = useCallback((request: TaskSaveRequest, key: string) => run(TaskSaveDocument, { ...request }, "taskSave", key), [run]);

  return { finish, reopen, save };
}

/**
 * Whom the person can give tasks to, loaded when the form opens: members for those who may read them, else employees
 * with a membership. Cost: two operations at the same time, `TaskMe` and `TaskMembers` or `TaskEmployees`, each time
 * the form opens.
 */
export function useTaskPeople(open: boolean): Person[] | null | "loading" {
  const client = useClient();
  const members = useCan("member.read");
  const employees = useCan("employee.read") && !members;
  const [people, setPeople] = useState<{ value: Person[] | null } | null>(null);
  useEffect(() => {
    if (!open || people) return;
    let current = true;
    const ask = { requestPolicy: "network-only" } as const;
    void Promise.all([
      client.query(TaskMeDocument, {}, ask).toPromise(),
      members ? client.query(TaskMembersDocument, {}, ask).toPromise() : null,
      employees ? client.query(TaskEmployeesDocument, {}, ask).toPromise() : null,
    ]).then(([me, memberList, employeeList]) => {
      // Without the person the form still makes tasks for them, who is then not asked; without a list, only "Me".
      if (current) setPeople({ value: me.data ? peopleOf({ ...me.data, members: memberList?.data?.members, employees: employeeList?.data?.employees }) : null });
    });
    return () => {
      current = false;
    };
  }, [open, people, client, members, employees]);
  return people ? people.value : "loading";
}
