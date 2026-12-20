"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect } from "react";
import { useClient } from "urql";
import {
  KnowledgeAddDocument,
  KnowledgeAskDocument,
  KnowledgeListDocument,
  KnowledgeRetryVersionDocument,
  KnowledgeUploadCreateDocument,
  KnowledgeWithdrawVersionDocument,
  type Audience,
  type KnowledgeListQuery,
} from "@/generated/graphql/staff";
import { ActionButton } from "@/ui/action-button";
import { newKey, useConnection, useRunChange } from "@/ui/data/client";
import { describeFailure, type Outcome } from "@/ui/data/outcome";
import { DataTable, type Column } from "@/ui/data-table";
import { EmptyState } from "@/ui/empty-state";
import type { UploadResult } from "@/ui/file-upload";
import { t } from "@/ui/messages";
import { useToast } from "@/ui/toast";
import { KnowledgeStatus, KnowledgeUpload, TryQuestion, type Citation } from "./knowledge-parts";
import { READING_REFRESH_MS, anyReading, audienceLabel, documentType, rowState, titleOf, type KnowledgeRow } from "./knowledge-shared";

type Connection = KnowledgeListQuery["knowledgeDocuments"];

/** The text of a refused or failed change, for the upload field. */
function problemOf(outcome: Exclude<Outcome<unknown>, { kind: "ok" }>): string {
  const failure = describeFailure(outcome);
  if (failure.kind === "fields") return failure.errors.map((error) => error.text).join(" ");
  if (failure.kind === "message") return failure.text;
  return t("errors.unknown");
}

/**
 * Documents that AI may quote, the upload, and "Try a question". While a file is being read the page loads the list
 * again every few seconds, until each file is ready or failed.
 */
export function KnowledgeView({ initial, canManage }: { initial: Connection; canManage: boolean }) {
  const run = useRunChange();
  const client = useClient();
  const router = useRouter();
  const pick = useCallback((result: KnowledgeListQuery) => result.knowledgeDocuments, []);
  const list = useConnection(KnowledgeListDocument, initial, {}, pick);
  const reading = anyReading(list.nodes);

  useEffect(() => {
    if (!reading) return;
    const timer = setInterval(() => router.refresh(), READING_REFRESH_MS);
    return () => clearInterval(timer);
  }, [reading, router]);

  const upload = useCallback(
    async (file: File, audience: Audience, report: (stage: "uploading" | "scanning") => void): Promise<UploadResult> => {
      const ticket = await run(KnowledgeUploadCreateDocument, { name: file.name, mimeType: documentType(file), size: String(file.size) }, "uploadCreate", newKey());
      if (ticket.kind !== "ok") return { ok: false, message: problemOf(ticket) };
      const { fileId, uploadUrl, headers } = ticket.value as { fileId: string; uploadUrl: string; headers: Record<string, string> };
      try {
        const sent = await fetch(uploadUrl, { method: "PUT", headers, body: file });
        // The link holds the size and type of the file as chosen; a file that changed since is refused by the store.
        if (!sent.ok) return { ok: false, message: t("knowledge.sendFailed") };
      } catch {
        return { ok: false, message: t("errors.offline") };
      }
      report("scanning");
      const added = await run(KnowledgeAddDocument, { title: titleOf(file.name), audience, fileId }, "knowledgeUpload", newKey());
      if (added.kind !== "ok") return { ok: false, message: problemOf(added) };
      list.upsert(added.value as KnowledgeRow);
      router.refresh();
      return { ok: true };
    },
    [run, list, router],
  );

  const ask = useCallback(
    async (query: string, audience: Audience): Promise<Citation[] | null> => {
      const result = await client.query(KnowledgeAskDocument, { query, audience }, { requestPolicy: "network-only" }).toPromise();
      return result.error || !result.data ? null : result.data.knowledgeSearch;
    },
    [client],
  );

  const columns: Column<KnowledgeRow>[] = [
    {
      key: "title",
      header: t("knowledge.document"),
      primary: true,
      cell: (row) => (
        <span className="flex flex-col">
          <span className="font-medium">{row.title}</span>
          {row.current && <span className="text-sm break-all text-text-muted">{row.current.file.name}</span>}
        </span>
      ),
    },
    { key: "audience", header: t("knowledge.audienceColumn"), cell: (row) => audienceLabel(row.audience) },
    { key: "status", header: t("knowledge.status"), cell: (row) => <KnowledgeStatus row={row} /> },
  ];
  if (canManage) columns.push({ key: "actions", header: t("knowledge.actions"), cell: (row) => <RowActions row={row} onDone={() => router.refresh()} /> });

  return (
    <div className="flex flex-col gap-8">
      {canManage && <KnowledgeUpload upload={upload} />}
      <DataTable
        caption={t("knowledge.listCaption")}
        columns={columns}
        rows={list.nodes}
        hasNextPage={list.hasNextPage}
        onLoadMore={() => void list.loadMore()}
        loadingMore={list.loadingMore}
        empty={<EmptyState title={t("knowledge.emptyTitle")} description={t("knowledge.emptyText")} />}
      />
      <TryQuestion ask={ask} />
    </div>
  );
}

/** Retry for a failed file; withdraw for a document that AI may use, which asks first. */
function RowActions({ row, onDone }: { row: KnowledgeRow; onDone: () => void }) {
  const run = useRunChange();
  const toast = useToast();
  const state = rowState(row.current?.status);
  const versionId = row.current?.id;
  if (!versionId) return null;
  if (state === "failed") {
    return (
      <ActionButton run={(key) => run(KnowledgeRetryVersionDocument, { versionId }, "knowledgeRetry", key)} onDone={onDone} onReload={onDone}>
        {t("knowledge.retry")}
      </ActionButton>
    );
  }
  if (state !== "ready" && state !== "review") return null;
  return (
    <ActionButton
      run={async (key) => {
        const outcome = await run(KnowledgeWithdrawVersionDocument, { versionId }, "knowledgeWithdraw", key);
        if (outcome.kind === "ok") toast({ tone: "success", message: t("knowledge.withdrawn", { title: row.title }) });
        // Withdrawn meanwhile, in another tab or by a colleague: nothing went wrong, the list is loaded again.
        if (outcome.kind === "refused" && outcome.errors.some((error) => error.code === "INVALID_TRANSITION")) {
          toast({ tone: "info", message: t("knowledge.alreadyWithdrawn", { title: row.title }) });
          return { kind: "ok", value: null } as const;
        }
        return outcome;
      }}
      onDone={onDone}
      onReload={onDone}
      confirm={{ title: t("knowledge.withdrawTitle", { title: row.title }), consequence: t("knowledge.withdrawConsequence"), confirmLabel: t("knowledge.withdraw"), destructive: true }}
    >
      {t("knowledge.withdraw")}
    </ActionButton>
  );
}
