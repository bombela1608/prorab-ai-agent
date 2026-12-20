"use client";

import { FileText } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { z } from "zod";
import { WorkAttachmentAddDocument, WorkNoteAddDocument, WorkPaymentRecordDocument, WorkUploadCreateDocument, type WorkOrderExtrasQuery } from "@/generated/graphql/staff";
import { newKey, useRunChange } from "@/ui/data/client";
import { describeFailure, type Outcome } from "@/ui/data/outcome";
import { MoneyField, SelectField, TextField } from "@/ui/fields";
import { FileUpload, type UploadResult } from "@/ui/file-upload";
import { Form, type Attempt } from "@/ui/form";
import { formatMoney, moneyText, parseMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { useToast } from "@/ui/toast";
import type { WorkVisit } from "../work-model";

// Notes, photos and money of the order of a visit (MVP-F8). They are saved on the order, so the office sees them
// there; they need a connection.

/** Photos a specialist can add. See "File" in docs/milestones/README.md#values. */
const PHOTO_TYPES = "image/jpeg,image/png,image/heic";
const FILE_MAX_BYTES = 25 * 1024 * 1024;
/** Longest note. See "Texts" in the values. */
const TEXT_MAX = 2000;
/** Browsers show these; HEIC is offered as a file to open. */
const SHOWN_IMAGES = new Set(["image/jpeg", "image/png"]);

type Extras = WorkOrderExtrasQuery;

/** The text of a refused or failed change, for a place that is not a form. */
function problemOf(outcome: Exclude<Outcome<unknown>, { kind: "ok" }>): string {
  const failure = describeFailure(outcome);
  if (failure.kind === "fields") return failure.errors.map((error) => error.text).join(" ");
  if (failure.kind === "message") return failure.text;
  return t("errors.unknown");
}

export function VisitExtras({ visit, extras }: { visit: WorkVisit; extras: Extras }) {
  const order = visit.order!;
  const run = useRunChange();
  const router = useRouter();
  // Each saved note starts its form again, empty; the number of notes would not change on a full page.
  const [notesSaved, setNotesSaved] = useState(0);
  const toast = useToast();

  const noteSchema = useMemo(() => z.object({ body: z.string().trim().min(1, t("errors.required")).max(TEXT_MAX, t("errors.tooLongMax", { max: TEXT_MAX })) }), []);
  const addNote = useCallback(
    (values: { body: string }, attempt: Attempt) => run(WorkNoteAddDocument, { orderId: order.id, body: values.body.trim() }, "noteAdd", attempt.key),
    [run, order.id],
  );

  const upload = useCallback(
    async (file: File, report: (stage: "uploading" | "scanning") => void): Promise<UploadResult> => {
      const ticket = await run(WorkUploadCreateDocument, { name: file.name, mimeType: file.type, size: String(file.size) }, "uploadCreate", newKey());
      if (ticket.kind !== "ok") return { ok: false, message: problemOf(ticket) };
      const { fileId, uploadUrl, headers } = ticket.value as { fileId: string; uploadUrl: string; headers: Record<string, string> };
      try {
        const sent = await fetch(uploadUrl, { method: "PUT", headers, body: file });
        if (!sent.ok) return { ok: false, message: t("errors.unknown") };
      } catch {
        return { ok: false, message: t("errors.offline") };
      }
      report("scanning");
      const added = await run(WorkAttachmentAddDocument, { orderId: order.id, fileId }, "attachmentAdd", newKey());
      if (added.kind !== "ok") return { ok: false, message: problemOf(added) };
      router.refresh();
      return { ok: true };
    },
    [run, order.id, router],
  );

  const balance = BigInt(order.balance.amount);
  const paymentSchema = useMemo(
    () =>
      z.object({
        amount: z.string().refine((text) => {
          const cents = parseMoney(text);
          return cents !== null && BigInt(cents) > BigInt(0);
        }, t("errors.invalid")),
        method: z.enum(["CASH", "CHECK"]),
      }),
    [],
  );
  const pay = useCallback(
    (values: { amount: string; method: "CASH" | "CHECK" }, attempt: Attempt) =>
      run(
        WorkPaymentRecordDocument,
        {
          input: {
            customerId: order.customer.id,
            method: values.method,
            amount: { amount: parseMoney(values.amount)!, currency: order.balance.currency },
            allocations: [],
            orderId: order.id,
          },
        },
        "paymentRecordOffline",
        attempt.key,
      ),
    [run, order],
  );

  const notes = extras.notes.nodes;
  const files = extras.attachments.nodes;
  return (
    <>
      <section aria-labelledby="notes-title" className="flex flex-col gap-3 border-t border-border pt-4">
        <h2 id="notes-title" className="text-lg font-semibold">
          {t("work.notesTitle")}
        </h2>
        {notes.length === 0 && files.length === 0 && <p className="text-text-muted">{t("work.noNotes")}</p>}
        {files.length > 0 && (
          <ul className="grid grid-cols-3 gap-2">
            {files.map(({ id, file }) => (
              <li key={id}>
                {file.downloadUrl && SHOWN_IMAGES.has(file.mimeType) ? (
                  <a href={file.downloadUrl} target="_blank" rel="noreferrer" aria-label={t("work.openFile", { name: file.name })}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- download links of the file store are not known to next/image */}
                    <img src={file.downloadUrl} alt={file.name} className="aspect-square w-full rounded-control object-cover" />
                  </a>
                ) : (
                  <a
                    href={file.downloadUrl ?? undefined}
                    className="flex aspect-square flex-col items-center justify-center gap-1 rounded-control border border-border p-2 text-center text-sm text-link underline"
                  >
                    <FileText aria-hidden size={24} />
                    <span className="break-all">{file.name}</span>
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
        {notes.length > 0 && (
          <ul className="flex flex-col gap-2">
            {notes.map((note) => (
              <li key={note.id} className="rounded-control bg-surface-muted p-3">
                <p className="whitespace-pre-line">{note.body}</p>
                <p className="text-sm text-text-muted">{note.author.name}</p>
              </li>
            ))}
          </ul>
        )}
        <FileUpload label={t("work.addPhoto")} accept={PHOTO_TYPES} maxSize={FILE_MAX_BYTES} hint={t("work.photoHint")} upload={upload} />
        {/* A new note starts empty: the form starts again after each saved note. */}
        <Form
          key={`note-${notesSaved}`}
          id={`work-note-${order.id}`}
          schema={noteSchema}
          defaultValues={{ body: "" }}
          submit={addNote}
          onSaved={() => {
            setNotesSaved((count) => count + 1);
            toast({ tone: "success", message: t("work.noteSaved") });
            router.refresh();
          }}
          submitLabel={t("work.addNote")}
        >
          <TextField name="body" label={t("work.note")} multiline touch required />
        </Form>
      </section>

      <section aria-labelledby="payment-title" className="flex flex-col gap-3 border-t border-border pt-4">
        <h2 id="payment-title" className="text-lg font-semibold">
          {t("work.paymentTitle")}
        </h2>
        <p className="text-text-muted">{t("work.balance", { amount: formatMoney(balance, order.balance.currency) })}</p>
        {/* The field offers the balance left, not the amount just paid: the form starts again with the new balance. */}
        <Form
          key={`payment-${balance}`}
          id={`work-payment-${order.id}`}
          schema={paymentSchema}
          defaultValues={{ amount: balance > BigInt(0) ? moneyText(balance) : "", method: "CASH" as const }}
          submit={pay}
          onSaved={(saved) => {
            const payment = saved as { amount: { amount: string; currency: string } };
            toast({ tone: "success", message: t("work.paymentSaved", { amount: formatMoney(payment.amount.amount, payment.amount.currency) }) });
            router.refresh();
          }}
          submitLabel={t("work.recordPayment")}
        >
          <p className="text-sm text-text-muted">{t("work.paymentHint")}</p>
          <MoneyField name="amount" label={t("work.amount")} currency={order.balance.currency} required />
          <SelectField
            name="method"
            label={t("work.method")}
            options={[
              { value: "CASH", label: t("work.methodCash") },
              { value: "CHECK", label: t("work.methodCheck") },
            ]}
            required
          />
        </Form>
      </section>
    </>
  );
}
