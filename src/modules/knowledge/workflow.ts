import type { Effect, Guard } from "@/platform/transitions";
import { WITHDRAWN_FILE_DAYS } from "./rules";
import { DAY_MS } from "@/platform/time/units";

// Guards and effects of the workflow of a knowledge document version (docs/state-machines.md#knowledge-document-version),
// PILOT-B2. The rows are in src/platform/transitions/definitions.ts. The uploader is told of a failed version by
// tellKnowledgeFailed in src/modules/notifications/handlers.ts (PILOT-B10).

/** A version can be read again only while its file is stored. */
export const fileStillStored: Guard = async ({ scope, record }) => {
  const file = await scope.tx.fileObject.findUnique({ where: { id: String(record.file_id) }, select: { deletedAt: true } });
  return file && file.deletedAt === null ? null : { code: "GUARD_FAILED", reason: "file_deleted", message: "The file of this version is deleted." };
};

/**
 * Another version of the same document is being published in this transaction. Its id comes in `values.replacedBy`,
 * so the old version is archived only by the one that takes its place.
 */
export const newerVersionPublished: Guard = async ({ scope, record, data }) => {
  const replacedBy = typeof data.values?.replacedBy === "string" ? data.values.replacedBy : null;
  const newer = replacedBy && (await scope.tx.knowledgeDocumentVersion.findFirst({ where: { id: replacedBy, documentId: String(record.document_id), status: "processing" }, select: { id: true } }));
  return newer ? null : { code: "GUARD_FAILED", reason: "not_replaced", message: "No newer version of the document is published." };
};

/** A file that failed its check is deleted by the next cleaning of files. */
export const deleteFileNow: Effect = async ({ scope, record }) => {
  await scope.tx.fileObject.update({ where: { id: String(record.file_id) }, data: { retentionUntil: scope.now, updatedAt: scope.now } });
};

/** Keeps the code of why the version failed, from `values.error`. */
export const keepError: Effect = async ({ scope, record, data }) => {
  const error = typeof data.values?.error === "string" ? data.values.error : null;
  await scope.tx.knowledgeDocumentVersion.update({ where: { id: record.id }, data: { error } });
};

/** A version read again starts without the error of its last try. */
export const clearError: Effect = async ({ scope, record }) => {
  await scope.tx.knowledgeDocumentVersion.update({ where: { id: record.id }, data: { error: null } });
};

/** The published version becomes the current one of its document, and searchable. */
export const makeCurrent: Effect = async ({ scope, record }) => {
  await scope.tx.knowledgeDocumentVersion.update({ where: { id: record.id }, data: { publishedAt: scope.now } });
  await scope.tx.knowledgeDocument.update({
    where: { id: String(record.document_id) },
    data: { currentVersionId: record.id, archivedAt: null, updatedAt: scope.now, version: { increment: 1 } },
  });
};

/** An archived version leaves search: its passages are deleted. */
export const deleteChunks: Effect = async ({ scope, record }) => {
  await scope.tx.knowledgeChunk.deleteMany({ where: { versionId: record.id } });
};

/** A withdrawn document has no current version, and its file is deleted after WITHDRAWN_FILE_DAYS days. */
export const withdrawDocument: Effect = async ({ scope, record }) => {
  await scope.tx.knowledgeDocument.update({
    where: { id: String(record.document_id) },
    data: { currentVersionId: null, archivedAt: scope.now, updatedAt: scope.now, version: { increment: 1 } },
  });
  await scope.tx.fileObject.update({ where: { id: String(record.file_id) }, data: { retentionUntil: new Date(scope.now.getTime() + WITHDRAWN_FILE_DAYS * DAY_MS), updatedAt: scope.now } });
};
