"use client";

import { Search } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import type { Audience, KnowledgeAskQuery } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { FileUpload, type UploadResult } from "@/ui/file-upload";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import { KNOWLEDGE_ACCEPT, KNOWLEDGE_MAX_BYTES, KNOWLEDGE_TYPES, documentType, fixText, matchPercent, rowState, type KnowledgeRow } from "./knowledge-shared";

// The parts of the knowledge page (PILOT-F3), without data access, so Storybook shows each state.

const CONTROL = "min-h-control-touch lg:min-h-control w-full rounded-control border border-border-input bg-surface px-3 text-base text-text";

/**
 * Upload of a document. Who may read it is chosen first; the file picker appears only after the choice, because the
 * audience of a document cannot be changed later.
 */
export function KnowledgeUpload({ upload }: { upload: (file: File, audience: Audience, report: (stage: "uploading" | "scanning") => void) => Promise<UploadResult> }) {
  const [audience, setAudience] = useState<Audience | null>(null);
  const name = useId();
  return (
    <section aria-labelledby="knowledge-upload-title" className="flex flex-col gap-3">
      <h2 id="knowledge-upload-title" className="text-lg font-semibold">
        {t("knowledge.uploadTitle")}
      </h2>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-base font-medium">{t("knowledge.audienceQuestion")}</legend>
        {(["CUSTOMER", "STAFF"] as const).map((value) => (
          <label key={value} className="flex min-h-control-touch lg:min-h-control cursor-pointer items-start gap-2">
            <input type="radio" name={name} value={value} checked={audience === value} onChange={() => setAudience(value)} className="mt-1 size-4" />
            <span>
              <span className="font-medium">{t(`knowledge.audience.${value}`)}</span>
              <span className="block text-sm text-text-muted">{t(`knowledge.audienceHint.${value}`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="text-sm text-text-muted">{t("knowledge.audienceFixed")}</p>
      {audience ? (
        // A new upload field for each audience, so a message of the other choice does not stay.
        <FileUpload
          key={audience}
          label={audience === "STAFF" ? t("knowledge.uploadStaff") : t("knowledge.uploadCustomer")}
          accept={KNOWLEDGE_ACCEPT}
          types={KNOWLEDGE_TYPES}
          typeOf={documentType}
          maxSize={KNOWLEDGE_MAX_BYTES}
          hint={t("knowledge.uploadHint")}
          upload={(file, report) => upload(file, audience, report)}
        />
      ) : (
        <p className="text-sm text-text-muted">{t("knowledge.chooseFirst")}</p>
      )}
    </section>
  );
}

/** The status of a document in words, and for a failed one how to fix the file. */
export function KnowledgeStatus({ row }: { row: KnowledgeRow }) {
  const state = rowState(row.current?.status);
  return (
    <div className="flex flex-col items-start gap-1">
      <StatusBadge machine="knowledgeVersion" state={state} />
      {state === "failed" && <p className="text-sm text-danger">{fixText(row.current?.error)}</p>}
      {state === "ready" && row.current && <p className="text-sm text-text-muted">{t("knowledge.passages", { count: row.current.chunkCount })}</p>}
    </div>
  );
}

export type Citation = KnowledgeAskQuery["knowledgeSearch"][number];

/** "Try a question": the passages that AI would find for a question, as a customer or as staff. */
export function TryQuestion({ ask }: { ask: (query: string, audience: Audience) => Promise<Citation[] | null> }) {
  const [query, setQuery] = useState("");
  const [audience, setAudience] = useState<Audience>("CUSTOMER");
  const [state, setState] = useState<{ kind: "idle" | "pending" | "failed" } | { kind: "done"; citations: Citation[] }>({ kind: "idle" });
  const ids = { query: useId(), audience: useId() };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    setState({ kind: "pending" });
    const citations = await ask(query.trim(), audience);
    setState(citations ? { kind: "done", citations } : { kind: "failed" });
  };

  return (
    <section aria-labelledby="knowledge-try-title" className="flex flex-col gap-3">
      <h2 id="knowledge-try-title" className="text-lg font-semibold">
        {t("knowledge.tryTitle")}
      </h2>
      <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-1 flex-col gap-1">
          <label htmlFor={ids.query} className="text-base font-medium">
            {t("knowledge.question")}
          </label>
          <input id={ids.query} value={query} onChange={(event) => setQuery(event.target.value)} required className={CONTROL} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={ids.audience} className="text-base font-medium">
            {t("knowledge.askAs")}
          </label>
          <select id={ids.audience} value={audience} onChange={(event) => setAudience(event.target.value as Audience)} className={CONTROL}>
            <option value="CUSTOMER">{t("knowledge.asCustomer")}</option>
            <option value="STAFF">{t("knowledge.asStaff")}</option>
          </select>
        </div>
        <Button type="submit" icon={<Search aria-hidden size={16} />} pending={state.kind === "pending"}>
          {t("knowledge.search")}
        </Button>
      </form>
      <div role="status">
        {state.kind === "failed" && <p className="text-danger">{t("knowledge.searchFailed")}</p>}
        {state.kind === "done" && state.citations.length === 0 && <p className="text-text-muted">{t("knowledge.nothingFound")}</p>}
      </div>
      {state.kind === "done" && state.citations.length > 0 && (
        <ol aria-label={t("knowledge.found")} className="flex flex-col gap-2">
          {state.citations.map((citation, index) => (
            <li key={`${citation.documentTitle}-${index}`} className="rounded-control border border-border bg-surface p-3">
              <p className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium">{citation.documentTitle}</span>
                <span className="text-sm text-text-muted">{t("knowledge.match", { percent: matchPercent(citation.score) })}</span>
              </p>
              <p className="mt-1 whitespace-pre-line">{citation.excerpt}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
