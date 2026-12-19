// Values of the knowledge of AI: PILOT-B2 in docs/milestones/pilot/backend.md, and "Document for AI" in
// docs/milestones/README.md#values.

/** Size of a passage: about 400 tokens, so a few passages fit in one answer of AI with room for the conversation. */
export const CHUNK_TOKENS = 400;
/** A passage repeats the last 50 tokens of the passage before it, so a sentence across the border is found in both. */
export const CHUNK_OVERLAP_TOKENS = 50;
/** Passages of one document. A longer one fails with `too_long`. */
export const CHUNKS_PER_DOCUMENT = 1_000;
/** Passages of all published documents of one company. Each search reads all of them, without an index. */
export const CHUNKS_PER_COMPANY = 20_000;

/** Best passages by meaning and best passages by words, which search joins. */
export const SEARCH_CANDIDATES = 30;
/** Passages that one search returns. */
export const SEARCH_RESULTS = 8;
/** The constant of reciprocal rank fusion: a passage scores 1 / (60 + rank) in each list it is in. */
export const RRF_K = 60;
/** If the embedding container does not answer a question within this time, search uses words only. */
export const QUESTION_EMBED_TIMEOUT_MS = 2_000;
/** Longest question that is searched. Longer text is cut, as a message of the chat is at most 2,000 characters. */
export const QUESTION_MAX = 2_000;

/**
 * Waits before the 2nd, 3rd, ... call to the embedding container while a document is read. Reading waits and repeats;
 * after the last one the version fails with `service_unavailable`. About 5 minutes in all, so a restart of the container
 * does not fail a document.
 */
export const EMBED_RETRY_DELAYS_MS = [5_000, 15_000, 60_000, 4 * 60_000];

/** A withdrawn document leaves search at once; its file is deleted after this many days. */
export const WITHDRAWN_FILE_DAYS = 7;

/** Longest title of a document. See "Texts" in the values: a name has 200 characters. */
export const TITLE_MAX = 200;

/** Why a version failed: the column `knowledge_document_version.error`. */
export const KNOWLEDGE_ERRORS = ["no_text", "password", "damaged", "too_long", "service_unavailable"] as const;
export type KnowledgeError = (typeof KNOWLEDGE_ERRORS)[number];

export const AUDIENCES = ["customer", "staff"] as const;
export type Audience = (typeof AUDIENCES)[number];

/**
 * The audiences whose documents a search for an audience may return. A customer conversation sees customer documents
 * only. Staff see both, because a staff question may need what customers are told.
 */
export function audiencesFor(audience: Audience): Audience[] {
  return audience === "customer" ? ["customer"] : ["customer", "staff"];
}
