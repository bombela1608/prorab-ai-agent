"use client";

import { useCallback, useState } from "react";
import { z } from "zod";
import { NoteAddDocument, type SubjectType } from "@/generated/graphql/staff";
import { useRunChange } from "@/ui/data/client";
import { useCan } from "@/ui/data/shell";
import { TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { formatMoment } from "@/ui/format";
import { t } from "@/ui/messages";

/** Longest note. See "Texts" in docs/milestones/README.md#values. */
const NOTE_MAX = 2000;

/** The permission that adds a note to each kind of record, as the server checks it. See docs/api/README.md, "Subjects". */
const MANAGE: Partial<Record<SubjectType, string>> = { LEAD: "lead.manage", CUSTOMER: "customer.manage", SALES_ORDER: "order.manage" };

const schema = z.object({ body: z.string().trim().min(1, t("errors.required")).max(NOTE_MAX, t("errors.tooLongMax", { max: NOTE_MAX })) });

export interface NoteRow {
  id: string;
  body: string;
  createdAt: string;
  author: { name: string };
}

/**
 * The notes of a record, newest first, and a form for a new one. Notes cannot be changed or deleted.
 * After a note is added, `onAdded` loads the page again.
 */
export function NotesPanel({ subject, notes, timeZone, onAdded }: { subject: { type: SubjectType; id: string }; notes: NoteRow[]; timeZone: string; onAdded: () => void }) {
  const run = useRunChange();
  const can = useCan("note.manage");
  const canChange = useCan(MANAGE[subject.type] ?? "");
  // A read-only company still shows the form: Form disables it and says why. See "Showing what is allowed" in docs/ui/README.md.
  const canAdd = can && canChange;
  // Each saved note starts the form again, empty. Not the number of notes: a full first page keeps its length, and a
  // note of a colleague would drop what is being typed.
  const [saved, setSaved] = useState(0);
  const add = useCallback(
    (values: z.infer<typeof schema>, attempt: Attempt) => run(NoteAddDocument, { subject, body: values.body.trim() }, "noteAdd", attempt.key),
    [run, subject],
  );
  return (
    <div className="flex flex-col gap-3">
      {notes.length === 0 ? (
        <p className="text-text-muted">{t("notes.none")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {notes.map((note) => (
            <li key={note.id} className="rounded-card border border-border p-3">
              <p className="whitespace-pre-line">{note.body}</p>
              <p className="mt-1 text-sm text-text-muted">
                {note.author.name} · {formatMoment(note.createdAt, timeZone)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {canAdd && (
        <Form
          key={saved}
          id={`note-${subject.id}`}
          schema={schema}
          defaultValues={{ body: "" }}
          submit={add}
          onSaved={() => {
            setSaved((count) => count + 1);
            onAdded();
          }}
          submitLabel={t("notes.add")}
        >
          <TextField name="body" label={t("notes.note")} multiline required />
        </Form>
      )}
    </div>
  );
}
