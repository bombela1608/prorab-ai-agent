import { z } from "zod";
import { defineCommand, ok, refused, type CommandScope } from "@/platform/commands";
import type { Transaction } from "@/platform/db";
import type { UserError } from "@/platform/errors";
import { eventBus } from "@/platform/events";
import { FileNotFoundError, fileStore } from "@/platform/files";
import { isUuid, newId } from "@/platform/ids";
import { log } from "@/platform/log";
import { CONTENT_CHECK_BYTES, contentMatches, FILE_MAX_BYTES, FILE_NAME_MAX, FILE_TYPES, isFileType, UNATTACHED_HOURS, UPLOAD_TYPES, type DocumentType, type FileType, type IMPORT_TYPE } from "./rules";
import { FILE_CHECKED } from "./events";
import { checkedKeyOf, uploadKeyOf } from "./keys";
import { isAttachmentSubject, subjectLabel } from "./subjects";
import { HOUR_MS } from "@/platform/time/units";

// Commands of files and attachments: MVP-B8. The browser sends a file straight to the file store with an upload link;
// the server checks it when it is attached.

const id = z.uuid();

const invalid = (field: string[], message: string, reason = "invalid"): UserError => ({ code: "VALIDATION", reason, message, field });
const refusedFile = (message: string): UserError => ({ code: "GUARD_FAILED", reason: "file_refused", message });
const actorId = (value: string | null) => (value && isUuid(value) ? value : null);

/**
 * Describes a file and returns a link to upload it. The file is pending until it is attached; one that is not attached
 * within 24 hours is deleted. Returns the ticket.
 */
export const createUpload = defineCommand({
  name: "file.upload",
  permission: "file.manage",
  input: z.object({ name: z.string(), mimeType: z.string(), size: z.bigint() }),
  async run(scope, input) {
    const { tx, tenantId, now } = scope;
    const name = input.name.trim();
    const errors: UserError[] = [];
    if (!name) errors.push(invalid(["name"], "The file needs a name.", "required"));
    if (name.length > FILE_NAME_MAX) errors.push(invalid(["name"], "The file name is too long.", "too_long"));
    if (!UPLOAD_TYPES.includes(input.mimeType)) errors.push({ ...refusedFile(`Only ${UPLOAD_TYPES.join(", ")} files are allowed.`), field: ["mimeType"] });
    if (input.size <= BigInt(0) || input.size > BigInt(FILE_MAX_BYTES)) errors.push({ ...refusedFile("A file must be larger than zero and at most 25 MB."), field: ["size"] });
    if (errors.length > 0) return refused(...errors);

    const fileId = newId();
    const storageKey = uploadKeyOf(tenantId, fileId);
    await tx.fileObject.create({
      data: {
        id: fileId,
        tenantId,
        storageKey,
        name,
        mimeType: input.mimeType,
        sizeBytes: input.size,
        uploadedByType: scope.actor.type,
        uploadedById: actorId(scope.actor.id),
        retentionUntil: new Date(now.getTime() + UNATTACHED_HOURS * HOUR_MS),
        createdAt: now,
        updatedAt: now,
      },
    });
    const link = await fileStore().uploadLink({ key: storageKey, contentType: input.mimeType, size: Number(input.size), now });
    return ok({ id: fileId, uploadUrl: link.url, headers: link.headers, expiresAt: link.expiresAt });
  },
});

/**
 * Attaches a file to a record that the person may change: their own upload, or a file on a record they may read. The
 * first time, the server reads the file: its size must be the declared one, and its first bytes must match its type.
 * Then it is checked and can be opened. Only INTERNAL attachments exist in the MVP, because customers have no access.
 * Cost: the first time, the four requests to the file store of checkPendingFile.
 */
export const addAttachment = defineCommand({
  name: "attachment.add",
  permission: "file.manage",
  input: z.object({ subject: z.object({ type: z.string(), id }), fileId: id, visibility: z.enum(["INTERNAL", "CUSTOMER"]) }),
  async run(scope, { subject, fileId, visibility }) {
    const { tx, tenantId, now } = scope;
    if (visibility !== "INTERNAL") return refused(invalid(["visibility"], "Customers cannot see files yet."));
    const label = isAttachmentSubject(subject.type) ? await subjectLabel(tx, scope, subject.type, subject.id, "manage") : null;
    if (label === null) return refused({ code: "NOT_FOUND", message: "No record has this id.", field: ["subject", "id"] });

    await tx.$executeRaw`select 1 from file_object where id = ${fileId}::uuid for update`;
    const file = await tx.fileObject.findFirst({ where: { id: fileId, deletedAt: null } });
    if (!file || file.scanState === "rejected" || !(await mayUseFile(scope, file))) return refused(invalid(["fileId"], "No file has this id."));
    const type = subject.type.toLowerCase();
    if ((await tx.attachment.count({ where: { subjectType: type, subjectId: subject.id, fileId } })) > 0) {
      return refused(invalid(["fileId"], "The file is already attached to this record.", "taken"));
    }
    // Word, text and Markdown files are for documents for AI only (#210).
    if (!isFileType(file.mimeType)) return refused({ ...refusedFile(`Only ${FILE_TYPES.join(", ")} files can be attached to a record.`), field: ["fileId"] });
    if (file.scanState === "pending") {
      const checked = await checkPendingFile(scope, file, file.mimeType);
      if (checked === "not_ready") return refused({ code: "GUARD_FAILED", reason: "file_not_ready", message: "The file is not uploaded.", field: ["fileId"] });
      if (checked === "not_matching") return refused({ ...refusedFile("The content does not match the type of the file, or its size differs."), field: ["fileId"] });
    }
    // An attached file is kept.
    await tx.fileObject.update({ where: { id: fileId }, data: { retentionUntil: null } });
    const attachmentId = newId();
    await tx.attachment.create({
      data: {
        id: attachmentId,
        tenantId,
        fileId,
        subjectType: type,
        subjectId: subject.id,
        visibility: "internal",
        addedByType: scope.actor.type,
        addedById: actorId(scope.actor.id),
        createdAt: now,
        updatedAt: now,
      },
    });
    return ok({ id: attachmentId });
  },
});

/**
 * Checks a pending file the first time it is used: its size must be the declared one, and its first bytes must match
 * `type`. A file that passes lies at its checked key and is `clean`. A file that fails stays pending. Locks the row of
 * the file. Cost: four requests to the file store while the transaction is open: the size of the upload, a copy inside
 * the store, the size of the copy, and its first CONTENT_CHECK_BYTES bytes. The upload is deleted after the commit, by
 * the handler of FILE_CHECKED.
 */
export async function checkPendingFile(
  scope: { tx: Transaction; tenantId: string; now: Date },
  file: { id: string; storageKey: string; sizeBytes: bigint },
  type: FileType | DocumentType | typeof IMPORT_TYPE,
): Promise<"clean" | "not_ready" | "not_matching"> {
  const { tx, tenantId, now } = scope;
  await tx.$executeRaw`select 1 from file_object where id = ${file.id}::uuid for update`;
  // The check reads a copy at a key that no upload link reaches, so the content cannot change after it (#55).
  const checkedKey = checkedKeyOf(tenantId, file.id);
  let start: Uint8Array;
  try {
    // The size comes first, so a large file is refused before any of it is copied or read.
    if (!(await sizeAllowed(file.storageKey, file))) return "not_matching";
    await fileStore().copy({ from: file.storageKey, to: checkedKey });
    // The upload link works for a while, so the copy is checked again: it may hold content sent after the first size.
    if (!(await sizeAllowed(checkedKey, file))) return discard(checkedKey, "not_matching");
    start = await fileStore().readStart(checkedKey, CONTENT_CHECK_BYTES);
  } catch (error) {
    if (error instanceof FileNotFoundError) return "not_ready";
    throw error;
  }
  if (!contentMatches(type, start)) return discard(checkedKey, "not_matching");
  // The malware scan comes with v1.0; until then a file whose content matches its type is clean.
  await tx.fileObject.update({ where: { id: file.id }, data: { storageKey: checkedKey, scanState: "clean", updatedAt: now, version: { increment: 1 } } });
  // The upload is no longer needed, but it is deleted only after the commit: see deleteCheckedUpload.
  await eventBus().publish(tx, { id: newId(), type: FILE_CHECKED, tenantId, occurredAt: now, entity: { type: "file_object", id: file.id }, data: {} });
  return "clean";
}

/** Is the file at this key of the declared size, and not larger than any file may be? */
async function sizeAllowed(key: string, file: { sizeBytes: bigint }): Promise<boolean> {
  const size = await fileStore().size(key);
  return BigInt(size) === file.sizeBytes && size <= FILE_MAX_BYTES;
}

/**
 * Deletes a copy that failed its check, and answers the refusal. If the delete fails, the refusal still stands: the
 * cleaning deletes the copy with its file.
 */
async function discard<T>(key: string, refusal: T): Promise<T> {
  await fileStore()
    .delete(key)
    .catch((error: unknown) => log.warn("A refused copy of a file was not deleted; the cleaning deletes it", { key, error: String(error) }));
  return refusal;
}

/**
 * May the person attach this file? A pending file only by the one who uploaded it; a checked file only if it is
 * already on a record that the person may read. Knowing the id of a file gives nothing.
 * Cost: one read of the attachments of a checked file, and one read of their records until one is reached.
 */
async function mayUseFile(scope: CommandScope, file: { id: string; scanState: string; uploadedByType: string; uploadedById: string | null }): Promise<boolean> {
  if (file.scanState === "pending") return file.uploadedByType === scope.actor.type && file.uploadedById === actorId(scope.actor.id);
  const attachments = await scope.tx.attachment.findMany({ where: { fileId: file.id }, select: { subjectType: true, subjectId: true } });
  for (const attachment of attachments) {
    const type = attachment.subjectType.toUpperCase();
    if (isAttachmentSubject(type) && (await subjectLabel(scope.tx, scope, type, attachment.subjectId)) !== null) return true;
  }
  return false;
}

/** Takes a file off a record that the person may change. A file that is then attached nowhere is deleted by the next cleaning. */
export const removeAttachment = defineCommand({
  name: "attachment.remove",
  permission: "file.manage",
  input: z.object({ id }),
  async run(scope, { id: attachmentId }) {
    const { tx, now } = scope;
    const attachment = await tx.attachment.findUnique({ where: { id: attachmentId } });
    const type = attachment?.subjectType.toUpperCase() ?? "";
    const label = attachment && isAttachmentSubject(type) ? await subjectLabel(tx, scope, type, attachment.subjectId, "manage") : null;
    if (!attachment || label === null) return refused({ code: "NOT_FOUND", message: "No attachment has this id.", field: ["id"] });
    await tx.attachment.delete({ where: { id: attachmentId } });
    const elsewhere = await tx.attachment.count({ where: { fileId: attachment.fileId } });
    const document = await tx.invoice.count({ where: { pdfFileId: attachment.fileId } });
    if (elsewhere === 0 && document === 0) await tx.fileObject.update({ where: { id: attachment.fileId }, data: { retentionUntil: now, updatedAt: now } });
    return ok({ id: attachmentId });
  },
});
