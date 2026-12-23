"use client";

import { Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useMemo, useRef, useState } from "react";
import { CustomerImportDocument, ImportUploadCreateDocument } from "@/generated/graphql/staff";
import { IMPORT_MAX_ROWS } from "@/modules/crm/import/parse";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { cn } from "@/ui/cn";
import { newKey, useRunChange } from "@/ui/data/client";
import { describeFailure, type Outcome } from "@/ui/data/outcome";
import { useShell } from "@/ui/data/shell";
import { DataTable, type Column } from "@/ui/data-table";
import { contactText, formatAddress } from "@/ui/format";
import { t, type MessageKey } from "@/ui/messages";
import { Steps, type StepState } from "@/ui/steps";
import { customerImportHref } from "../customer-paths";
import { exampleOf, guessTargets, mappingOf, PREVIEW_ROWS, previewOf, readFile, savedColumnsOf, TARGETS, withSaved, type PreviewRow, type Target } from "./import-file";
import { rememberImport, useLastImport } from "./import-memory";

// The import of customers (PILOT-F7): choose a file, match its columns, see the preview, start. The file is read and
// checked in the browser; the server reads it again and checks each row.

/** The type of the upload, whatever the computer calls a CSV file (Windows says application/vnd.ms-excel). */
const CSV_TYPE = "text/csv";
/** What the file chooser offers. */
const CSV_ACCEPT = ".csv,text/csv,application/vnd.ms-excel";
/** The value of "Do not import" in the choice of a column. */
const SKIP = "";

type Stage = "file" | "columns" | "preview" | "started";
const STAGES: readonly Stage[] = ["file", "columns", "preview", "started"];

/** The page of one import: its progress and result. */
const importJobHref = (slug: string, id: string) => `${customerImportHref(slug)}/${encodeURIComponent(id)}`;

type Loaded = { name: string; bytes: Uint8Array; header: string[]; rows: { line: number; cells: string[] }[] };

/** A count as the page writes it, such as 1,000. */
const formatCount = (value: number) => value.toLocaleString("en-US");

const targetLabel = (target: Target) => t(`customers.import.target.${target.replace(".", "_")}` as MessageKey);

function failureText(outcome: Exclude<Outcome<unknown>, { kind: "ok" }>): string {
  const failure = describeFailure(outcome);
  if (failure.kind === "fields") return failure.errors.map((error) => error.text).join(" ");
  if (failure.kind === "message") return failure.text;
  return t("errors.unknown");
}

export function ImportView({ country }: { country: string }) {
  const { slug, memberId } = useShell();
  const run = useRunChange();
  const router = useRouter();
  const last = useLastImport(memberId);
  const [stage, setStage] = useState<Stage>("file");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [targets, setTargets] = useState<(Target | null)[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const preview = useMemo(() => (loaded && stage === "preview" ? previewOf(loaded, targets, country) : null), [loaded, targets, country, stage]);

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setProblem(null);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const read = readFile(bytes);
    if (!read.ok) return setProblem(t(`import.reasons.${read.problem.reason}`, { limit: IMPORT_MAX_ROWS.toLocaleString("en-US") }));
    if (read.file.rows.length === 0) return setProblem(t("customers.import.noRows"));
    setLoaded({ name: file.name, bytes, ...read.file });
    setTargets(withSaved(read.file.header, guessTargets(read.file.header), last?.columns ?? null));
    setStage("columns");
  };

  const pick = (column: number, value: string) => {
    const target = value === SKIP ? null : (value as Target);
    // A field has one column: choosing it here takes it from the other column.
    setTargets((current) => current.map((old, index) => (index === column ? target : old === target ? null : old)));
  };

  const showPreview = () => {
    if (!targets.includes("name")) return setProblem(t("customers.import.nameNeeded"));
    setProblem(null);
    setStage("preview");
  };

  const start = async () => {
    if (!loaded || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const ticket = await run(ImportUploadCreateDocument, { name: loaded.name, mimeType: CSV_TYPE, size: String(loaded.bytes.byteLength) }, "uploadCreate", newKey());
      if (ticket.kind !== "ok") return setProblem(failureText(ticket));
      const { fileId, uploadUrl, headers } = ticket.value as { fileId: string; uploadUrl: string; headers: Record<string, string> };
      try {
        const sent = await fetch(uploadUrl, { method: "PUT", headers, body: new Blob([loaded.bytes.slice()], { type: CSV_TYPE }) });
        if (!sent.ok) return setProblem(t("errors.unknown"));
      } catch {
        return setProblem(t("errors.offline"));
      }
      const job = await run(CustomerImportDocument, { fileId, mapping: mappingOf(loaded.header, targets) }, "customerImport", newKey());
      if (job.kind !== "ok") return setProblem(failureText(job));
      const jobId = (job.value as { id: string }).id;
      rememberImport(memberId, { jobId, columns: savedColumnsOf(loaded.header, targets) });
      setStage("started");
      router.push(importJobHref(slug, jobId));
    } finally {
      setBusy(false);
    }
  };

  const steps = STAGES.map((key, index) => {
    const at = STAGES.indexOf(stage);
    const state: StepState = index < at || stage === "started" ? "done" : index === at ? "current" : "next";
    return { key, label: t(`customers.import.step.${key}`), state };
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="sm:max-w-xs">
        <Steps label={t("customers.import.stepsLabel")} steps={steps} />
      </div>
      {problem && (
        <Callout tone="danger" live>
          {problem}
        </Callout>
      )}
      {stage === "file" && last && (
        <p className="text-base">
          <Link href={importJobHref(slug, last.jobId)} className="font-medium text-brand underline">
            {t("customers.import.openLast")}
          </Link>
        </p>
      )}
      {stage === "file" && <FileStep onFile={choose} />}
      {stage === "columns" && loaded && (
        <section aria-labelledby="import-columns" className="flex flex-col gap-4">
          <h2 id="import-columns" className="text-lg font-semibold text-text">
            {t("customers.import.columnsTitle", { name: loaded.name })}
          </h2>
          <p className="text-base text-text-muted">{t("customers.import.columnsHint")}</p>
          <ColumnTable loaded={loaded} targets={targets} onPick={pick} />
          <div className="flex flex-wrap gap-2">
            <Button tone="primary" onClick={showPreview}>
              {t("customers.import.showPreview")}
            </Button>
            <Button onClick={() => (setStage("file"), setProblem(null))}>{t("customers.import.back")}</Button>
          </div>
        </section>
      )}
      {stage === "preview" && loaded && preview && (
        <section aria-labelledby="import-preview" className="flex flex-col gap-4">
          <h2 id="import-preview" className="text-lg font-semibold text-text">
            {t("customers.import.previewTitle")}
          </h2>
          <p className="text-base text-text">
            {t("customers.import.previewSummary", { total: formatCount(loaded.rows.length), shown: Math.min(PREVIEW_ROWS, loaded.rows.length) })}{" "}
            {preview.refused > 0 && <span className="font-semibold text-danger">{t("customers.import.previewRefused", { count: formatCount(preview.refused) })}</span>}
          </p>
          <PreviewTable rows={preview.rows} />
          <p className="text-sm text-text-muted">{t("customers.import.knownHint")}</p>
          <div className="flex flex-wrap gap-2">
            <Button tone="primary" onClick={() => void start()} disabled={busy} aria-busy={busy || undefined}>
              {busy ? t("customers.import.starting") : t("customers.import.start", { total: formatCount(loaded.rows.length) })}
            </Button>
            <Button onClick={() => (setStage("columns"), setProblem(null))} disabled={busy}>
              {t("customers.import.back")}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}

function FileStep({ onFile }: { onFile: (file: File | undefined) => void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <section aria-labelledby={`${id}-title`} className="flex max-w-xl flex-col gap-3">
      <h2 id={`${id}-title`} className="text-lg font-semibold text-text">
        {t("customers.import.fileTitle")}
      </h2>
      <p className="text-base text-text-muted">{t("customers.import.fileHint", { rows: IMPORT_MAX_ROWS.toLocaleString("en-US") })}</p>
      <label
        htmlFor={id}
        onDragOver={(event) => (event.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          onFile(event.dataTransfer.files[0]);
        }}
        className={cn(
          "flex min-h-control-touch cursor-pointer items-center justify-center gap-2 rounded-control border-2 border-dashed p-4 text-base font-medium text-text focus-within:outline-2 focus-within:outline-brand",
          over ? "border-brand bg-surface-muted" : "border-border-input bg-surface",
        )}
      >
        <Upload aria-hidden size={20} />
        {t("customers.import.chooseFile")}
        <input
          id={id}
          ref={input}
          type="file"
          accept={CSV_ACCEPT}
          className="sr-only"
          onChange={(event) => {
            onFile(event.target.files?.[0]);
            if (input.current) input.current.value = "";
          }}
        />
      </label>
      <p className="text-sm text-text-muted">{t("customers.import.spreadsheetHint")}</p>
    </section>
  );
}

/** The columns of the file, each with an example and its field. A plain table, so each choice exists once on phones too. */
function ColumnTable({ loaded, targets, onPick }: { loaded: Loaded; targets: (Target | null)[]; onPick: (column: number, value: string) => void }) {
  return (
    <div className="overflow-x-auto rounded-card border border-border bg-surface">
      <table className="w-full border-collapse text-left text-base">
        <caption className="sr-only">{t("customers.import.columnsCaption")}</caption>
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className="px-4 py-3 text-sm font-semibold text-text-muted">{t("customers.import.column")}</th>
            <th scope="col" className="px-4 py-3 text-sm font-semibold text-text-muted">{t("customers.import.example")}</th>
            <th scope="col" className="px-4 py-3 text-sm font-semibold text-text-muted">{t("customers.import.field")}</th>
          </tr>
        </thead>
        <tbody>
          {loaded.header.map((header, index) => {
            const name = header || t("customers.import.unnamed", { number: index + 1 });
            const example = exampleOf(loaded, index);
            return (
              <tr key={index} className="border-b border-border last:border-b-0">
                <th scope="row" className="px-4 py-3 font-medium text-text">{name}</th>
                <td className="max-w-xs truncate px-4 py-3 text-text-muted">{example || "—"}</td>
                <td className="px-4 py-2">
                  <select
                    aria-label={t("customers.import.fieldOf", { column: name })}
                    value={targets[index] ?? SKIP}
                    onChange={(event) => onPick(index, event.target.value)}
                    className="min-h-control-touch lg:min-h-control w-48 rounded-control border border-border-input bg-surface px-3 text-base text-text sm:w-56"
                  >
                    <option value={SKIP}>{t("customers.import.skip")}</option>
                    {TARGETS.map((target) => (
                      <option key={target} value={target}>
                        {targetLabel(target)}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

type PreviewLine = PreviewRow & { id: string };

function PreviewTable({ rows }: { rows: PreviewRow[] }) {
  const lines: PreviewLine[] = rows.map((row) => ({ ...row, id: String(row.line) }));
  const value = (row: PreviewLine, pick: (customer: Extract<PreviewRow, { ok: true }>["customer"]) => string | null) => (row.ok ? pick(row.customer) || "—" : "—");
  const columns: Column<PreviewLine>[] = [
    { key: "line", header: t("customers.import.row"), cell: (row) => t("customers.import.rowNumber", { line: row.line }), primary: true },
    { key: "name", header: t("customers.name"), cell: (row) => (row.ok ? row.customer.displayName : t("customers.import.notImported")) },
    { key: "phone", header: t("customers.phone"), cell: (row) => value(row, (customer) => (customer.phone ? contactText({ kind: "PHONE", value: customer.phone }) : null)) },
    { key: "email", header: t("customers.email"), cell: (row) => value(row, (customer) => customer.email) },
    { key: "address", header: t("customers.addressColumn"), cell: (row) => value(row, (customer) => (customer.address ? formatAddress(customer.address) : null)) },
    {
      key: "check",
      header: t("customers.import.check"),
      cell: (row) =>
        row.ok ? <span className="text-success">{t("customers.import.ready")}</span> : <span className="font-semibold text-danger">{t(`import.reasons.${row.reason}`)}</span>,
    },
  ];
  return <DataTable caption={t("customers.import.previewCaption")} columns={columns} rows={lines} empty={null} />;
}
