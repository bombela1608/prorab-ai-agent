import { createHash } from "node:crypto";
import type { CommandScope } from "@/platform/commands";
import type { Actor } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { embedderFor, EmbedderUnavailableError } from "@/platform/embeddings";
import type { DomainEvent, EventBus } from "@/platform/events";
import { FileNotFoundError, fileStore } from "@/platform/files";
import { newId } from "@/platform/ids";
import { log } from "@/platform/log";
import { withTenant } from "@/platform/tenancy";
import { KNOWLEDGE_DOCUMENT_VERSION, mustTransition, transition } from "@/platform/transitions";
import { readDocument } from "./reading";
import { CHUNKS_PER_COMPANY, CHUNKS_PER_DOCUMENT, EMBED_RETRY_DELAYS_MS, type KnowledgeError } from "./rules";
import { splitIntoPassages, type Passage } from "./splitting";

// Reading, splitting and embedding of a document version in the worker (PILOT-B2), in the job group `knowledge`.

/** The events after which a version is read: its file passed the check, or a person asked to read it again. */
export const READ_EVENTS = [`${KNOWLEDGE_DOCUMENT_VERSION.machine}.scan_passed`, `${KNOWLEDGE_DOCUMENT_VERSION.machine}.retried`];

/** Who publishes a version or marks it failed. */
const WORKER_ACTOR: Actor = { type: "system", id: null };

/** Passages written in one statement, so 1,000 vectors of 1,024 numbers do not make one very large statement. */
const INSERT_BATCH = 100;

export interface ProcessOptions {
  /** Waits between calls to the embedding container. Tests make them short. */
  retryDelaysMs?: number[];
}

const scopeOf = (tx: Transaction, tenantId: string, event: DomainEvent, now: Date): CommandScope => ({ tx, tenantId, actor: WORKER_ACTOR, requestId: event.id, now, can: () => true });

/** Embeds the texts, and repeats after the waits of `delays` while the container does not answer. Null after the last. */
async function embedWithRepeats(tenantId: string, texts: string[], delays: number[]): Promise<{ vectors: number[][]; model: string } | null> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const service = await embedderFor(tenantId);
      return { vectors: await service.embed(texts), model: service.model };
    } catch (error) {
      if (!(error instanceof EmbedderUnavailableError)) throw error;
      if (attempt >= delays.length) return null;
      log.warn("The embedding service did not answer; reading waits and repeats", { attempt: attempt + 1 });
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
  }
}

/**
 * Reads the file of a version that is `processing`, splits it, embeds the passages and publishes the version: the
 * passages, the archive of the previous version and the new status are one transaction, so search finds exactly one
 * version of the document at any time. A file that cannot be read, has too many passages, or cannot be embedded after
 * all repeats makes the version `failed` with its code. A repeated event finds the version in another status and does
 * nothing. Cost: one read of the file, one reading process, one call to the embedding container per 16 passages, then
 * one transaction with one insert per 100 passages.
 */
export async function processVersion(event: DomainEvent, options: ProcessOptions = {}): Promise<void> {
  const { tenantId } = event;
  const versionId = event.entity.id;
  const version = await withTenant(tenantId, (tx) => tx.knowledgeDocumentVersion.findUnique({ where: { id: versionId }, include: { file: true } }));
  if (!version || version.status !== "processing") return;

  const fail = (error: KnowledgeError) =>
    withTenant(tenantId, async (tx) => {
      // The event id makes a repeated failure harmless.
      const result = await transition(scopeOf(tx, tenantId, event, new Date()), { workflow: KNOWLEDGE_DOCUMENT_VERSION, id: versionId }, "indexing_failed", { eventId: event.id, values: { error } });
      if (!result.ok) log.info("The version changed while it was read; nothing to do", { versionId, code: result.errors[0].code });
    });

  let content: Uint8Array;
  try {
    content = await fileStore().read(version.file.storageKey);
  } catch (error) {
    if (error instanceof FileNotFoundError) return fail("damaged");
    throw error;
  }
  const read = await readDocument(content, version.file.mimeType);
  if ("error" in read) return fail(read.error);
  const passages = splitIntoPassages(read.blocks);
  if (passages.length === 0) return fail("no_text");
  if (passages.length > CHUNKS_PER_DOCUMENT) return fail("too_long");
  // The passages of other published documents, with those of this one, must stay within the limit of the company.
  const others = await withTenant(tenantId, (tx) =>
    tx.knowledgeChunk.count({ where: { versionRow: { status: "published", documentId: { not: version.documentId } } } }),
  );
  if (others + passages.length > CHUNKS_PER_COMPANY) return fail("too_long");

  const embedded = await embedWithRepeats(tenantId, passages.map(textToEmbed), options.retryDelaysMs ?? EMBED_RETRY_DELAYS_MS);
  if (!embedded) return fail("service_unavailable");

  await withTenant(tenantId, async (tx) => {
    const scope = scopeOf(tx, tenantId, event, new Date());
    await tx.$executeRaw`select 1 from knowledge_document_version where id = ${versionId}::uuid for update`;
    const current = await tx.knowledgeDocumentVersion.findUniqueOrThrow({ where: { id: versionId }, select: { status: true } });
    if (current.status !== "processing") return;
    await insertPassages(tx, tenantId, versionId, passages, embedded);
    await tx.knowledgeDocumentVersion.update({ where: { id: versionId }, data: { checksum: createHash("sha256").update(content).digest("hex") } });
    // The previous version leaves search in the same transaction in which this one enters it.
    const previous = await tx.knowledgeDocumentVersion.findFirst({ where: { documentId: version.documentId, status: "published" }, select: { id: true } });
    if (previous) await mustTransition(scope, { workflow: KNOWLEDGE_DOCUMENT_VERSION, id: previous.id }, "replaced", { values: { replacedBy: versionId } });
    await mustTransition(scope, { workflow: KNOWLEDGE_DOCUMENT_VERSION, id: versionId }, "indexed", { eventId: event.id });
  });
}

/** The text whose vector is stored: the headings tell what the passage is about. */
function textToEmbed(passage: Passage): string {
  return passage.heading ? `${passage.heading}\n${passage.content}` : passage.content;
}

async function insertPassages(tx: Transaction, tenantId: string, versionId: string, passages: Passage[], embedded: { vectors: number[][]; model: string }) {
  for (let start = 0; start < passages.length; start += INSERT_BATCH) {
    const rows = passages.slice(start, start + INSERT_BATCH).map((passage, index) => ({
      id: newId(),
      position: start + index,
      heading: passage.heading,
      content: passage.content,
      embedding: `[${embedded.vectors[start + index].join(",")}]`,
    }));
    await tx.$executeRaw`
      insert into knowledge_chunk (id, tenant_id, version_id, position, heading, content, embedding, embedding_model)
      select row.id, ${tenantId}::uuid, ${versionId}::uuid, row.position, row.heading, row.content, row.embedding::vector, ${embedded.model}
      from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as row(id uuid, position integer, heading text, content text, embedding text)`;
  }
}

/** Adds the handlers of this module to the event bus. The worker calls it once. */
export function registerKnowledgeHandlers(bus: EventBus): void {
  for (const type of READ_EVENTS) bus.on(type, (event) => processVersion(event), { group: "knowledge" });
}
