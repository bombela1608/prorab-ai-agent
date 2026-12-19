import { z } from "zod";
import { checkPendingFile } from "@/modules/files/commands";
import { isDocumentType } from "@/modules/files/rules";
import { defineCommand, ok, refused, type CommandResult } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { isUuid, newId } from "@/platform/ids";
import { created, KNOWLEDGE_DOCUMENT_VERSION, transition } from "@/platform/transitions";
import { TITLE_MAX } from "./rules";

// Commands of documents for AI: PILOT-B2 in docs/milestones/pilot/backend.md. Each returns the id of its record; the
// resolver reads it after the change.

const id = z.uuid();
const invalid = (field: string[], message: string, reason = "invalid"): UserError => ({ code: "VALIDATION", reason, message, field });
const actorId = (value: string | null) => (value && isUuid(value) ? value : null);

/**
 * Adds an uploaded file as a new document, or as a new version of a document. The file must be the person's own upload
 * of a PDF, Word, text or Markdown file. Its size and first bytes are checked: a file that passes is read by the worker
 * (`scan_passed`); one that fails becomes `failed` with `damaged` and is deleted (`scan_failed`). A new version keeps
 * the published one in search until it is ready. The audience of a document cannot be changed.
 * Cost: one read of the document and the file, the four requests to the file store of checkPendingFile, two inserts
 * and one transition.
 */
export const uploadKnowledge = defineCommand({
  name: "knowledge.upload",
  permission: "knowledge.manage",
  input: z.object({ documentId: id.nullish(), title: z.string(), audience: z.enum(["CUSTOMER", "STAFF"]), fileId: id }),
  async run(scope, input): Promise<CommandResult<{ id: string }>> {
    const { tx, tenantId, now } = scope;
    const title = input.title.trim();
    const audience = input.audience.toLowerCase();
    const errors: UserError[] = [];
    if (!title) errors.push(invalid(["title"], "Enter the title.", "required"));
    if (title.length > TITLE_MAX) errors.push(invalid(["title"], "The title is too long.", "too_long"));

    const file = await tx.fileObject.findFirst({ where: { id: input.fileId, deletedAt: null } });
    // Only a file that the person uploaded and that nothing uses yet: knowing the id of another file gives nothing.
    const own = file && file.scanState === "pending" && file.uploadedByType === scope.actor.type && file.uploadedById === actorId(scope.actor.id);
    if (!file || !own) errors.push(invalid(["fileId"], "No file has this id."));
    else if (!isDocumentType(file.mimeType)) errors.push(invalid(["fileId"], "A document must be a PDF, Word, text or Markdown file."));

    let document = input.documentId ? await tx.knowledgeDocument.findUnique({ where: { id: input.documentId } }) : null;
    if (input.documentId && !document) return refused({ code: "NOT_FOUND", message: "No document has this id.", field: ["documentId"] });
    if (document && document.audience !== audience) errors.push(invalid(["audience"], "The audience of a document cannot be changed. Withdraw it and upload it again."));
    if (title && (await tx.knowledgeDocument.count({ where: { title, ...(document ? { id: { not: document.id } } : {}) } })) > 0) {
      errors.push(invalid(["title"], "Another document has this title.", "taken"));
    }
    if (errors.length > 0 || !file) return refused(...errors);

    if (!document) {
      document = await tx.knowledgeDocument.create({ data: { id: newId(), tenantId, title, audience, createdAt: now, updatedAt: now } });
    } else if (document.title !== title) {
      await tx.knowledgeDocument.update({ where: { id: document.id }, data: { title, updatedAt: now, version: { increment: 1 } } });
    }
    // Version numbers count up per document; the row of the document is locked, so two uploads never get the same one.
    await tx.$executeRaw`select 1 from knowledge_document where id = ${document.id}::uuid for update`;
    const last = await tx.knowledgeDocumentVersion.findFirst({ where: { documentId: document.id }, orderBy: { versionNo: "desc" }, select: { versionNo: true } });
    const versionId = newId();
    await tx.knowledgeDocumentVersion.create({
      data: {
        id: versionId,
        tenantId,
        documentId: document.id,
        versionNo: (last?.versionNo ?? 0) + 1,
        fileId: file.id,
        // Filled with the SHA-256 of the content when the worker reads the file.
        checksum: "",
        uploadedBy: actorId(scope.actor.id)!,
        createdAt: now,
        updatedAt: now,
      },
    });
    await created(scope, { workflow: KNOWLEDGE_DOCUMENT_VERSION, id: versionId });

    const checked = await checkPendingFile(scope, file, file.mimeType as Parameters<typeof checkPendingFile>[2]);
    if (checked === "not_ready") return refused({ code: "GUARD_FAILED", reason: "file_not_ready", message: "The file is not uploaded.", field: ["fileId"] });
    // The document keeps its file as long as it exists; a withdrawal or a failed check sets a time again.
    if (checked === "clean") await tx.fileObject.update({ where: { id: file.id }, data: { retentionUntil: null } });
    const event = checked === "clean" ? "scan_passed" : "scan_failed";
    const result = await transition(scope, { workflow: KNOWLEDGE_DOCUMENT_VERSION, id: versionId }, event, checked === "clean" ? {} : { values: { error: "damaged" } });
    if (!result.ok) return refused(...result.errors);
    return ok({ id: document.id });
  },
});

/** Removes the published version of a document from search at once. Its file is deleted after 7 days. */
export const withdrawKnowledge = defineCommand({
  name: "knowledge.withdraw",
  permission: "knowledge.manage",
  input: z.object({ versionId: id }),
  async run(scope, { versionId }): Promise<CommandResult<{ id: string }>> {
    const result = await transition(scope, { workflow: KNOWLEDGE_DOCUMENT_VERSION, id: versionId }, "withdrawn");
    return result.ok ? ok({ id: versionId }) : refused(...result.errors);
  },
});

/** Reads a failed version again, while its file is stored. */
export const retryKnowledge = defineCommand({
  name: "knowledge.retry",
  permission: "knowledge.manage",
  input: z.object({ versionId: id }),
  async run(scope, { versionId }): Promise<CommandResult<{ id: string }>> {
    const result = await transition(scope, { workflow: KNOWLEDGE_DOCUMENT_VERSION, id: versionId }, "retried");
    return result.ok ? ok({ id: versionId }) : refused(...result.errors);
  },
});
