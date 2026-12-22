import { embedderFor, EmbedderUnavailableError } from "@/platform/embeddings";
import { log } from "@/platform/log";
import { withTenant } from "@/platform/tenancy";
import { audiencesFor, QUESTION_EMBED_TIMEOUT_MS, QUESTION_MAX, RRF_K, SEARCH_CANDIDATES, SEARCH_RESULTS, type Audience } from "./rules";

// Search in the published documents of one company (PILOT-B2): the best passages by meaning and by words, joined by
// reciprocal rank fusion.

export interface Citation {
  chunkId: string;
  documentId: string;
  versionId: string;
  documentTitle: string;
  heading: string | null;
  excerpt: string;
  /** The sum of 1 / (RRF_K + rank) over both lists. */
  score: number;
}

/**
 * Shorter words of a question, such as "a", "is" or "de", are left out of the search by words: they are in almost every
 * passage, and the words list has no weight for rare words. Numbers count at any length.
 */
const WORD_MIN_LENGTH = 3;

/** The vector of a question, or null if the embedding container does not answer within QUESTION_EMBED_TIMEOUT_MS. */
async function questionVector(tenantId: string, question: string): Promise<{ vector: string; model: string } | null> {
  const service = await embedderFor(tenantId);
  try {
    const [vector] = await service.embed([question], { timeoutMs: QUESTION_EMBED_TIMEOUT_MS });
    return { vector: `[${vector.join(",")}]`, model: service.model };
  } catch (error) {
    if (!(error instanceof EmbedderUnavailableError)) throw error;
    log.warn("The embedding service did not answer a question; search uses words only");
    return null;
  }
}

/**
 * The SEARCH_RESULTS best passages of published documents for a question. The audience filter is part of the query:
 * a customer question never sees a passage of a staff document. If the embedding container does not answer within
 * QUESTION_EMBED_TIMEOUT_MS, only words count. The query runs in withTenant, so row-level security limits it to the
 * company; the question is embedded before, so no transaction waits for the container.
 * Cost: one call to the embedding container and one query, which reads every passage of the company and audience,
 * because an index over all companies could return too few passages after the filter for one company.
 */
export async function searchKnowledge(tenantId: string, question: string, audience: Audience): Promise<Citation[]> {
  const text = question.trim().slice(0, QUESTION_MAX);
  if (!text) return [];
  const meaning = await questionVector(tenantId, text);
  const audiences = audiencesFor(audience);
  // One statement, so both lists see the same published versions, also while a document is replaced.
  // The vector list reads a MATERIALIZED set without order, so PostgreSQL never takes a vector index for it.
  const rows = await withTenant(tenantId, (tx) => tx.$queryRaw<{ chunk_id: string; document_id: string; version_id: string; title: string; heading: string | null; content: string; score: number }[]>`
    with scoped as materialized (
      select c.id, c.heading, c.content, c.search, c.embedding, c.embedding_model, c.version_id, d.id as document_id, d.title
      from knowledge_chunk c
      join knowledge_document_version v on v.tenant_id = c.tenant_id and v.id = c.version_id and v.status = 'published'
      join knowledge_document d on d.tenant_id = v.tenant_id and d.id = v.document_id
      where d.audience = any(${audiences}::text[])
    ),
    question as (
      select to_tsquery('simple', coalesce(nullif(array_to_string(array(
        select quote_literal(word) from unnest(tsvector_to_array(to_tsvector('simple', ${text}))) as word
        where length(word) >= ${WORD_MIN_LENGTH} or word ~ '^[0-9]+$'
      ), ' | '), ''), '')) as words
    ),
    by_meaning as (
      select id, row_number() over (order by embedding <=> ${meaning?.vector ?? null}::vector, id) as rank
      from scoped
      where ${meaning !== null} and embedding_model = ${meaning?.model ?? ""}
      order by rank
      limit ${SEARCH_CANDIDATES}
    ),
    by_words as (
      select scoped.id, row_number() over (order by ts_rank(scoped.search, question.words) desc, scoped.id) as rank
      from scoped, question
      where scoped.search @@ question.words
      order by rank
      limit ${SEARCH_CANDIDATES}
    ),
    joined as (
      select id, sum(1.0 / (${RRF_K} + rank))::float8 as score
      from (select id, rank from by_meaning union all select id, rank from by_words) as ranks
      group by id
    )
    select scoped.id as chunk_id, scoped.document_id, scoped.version_id, scoped.title, scoped.heading, scoped.content, joined.score
    from joined join scoped on scoped.id = joined.id
    order by joined.score desc, scoped.id
    limit ${SEARCH_RESULTS}`);
  return rows.map((row) => ({ chunkId: row.chunk_id, documentId: row.document_id, versionId: row.version_id, documentTitle: row.title, heading: row.heading, excerpt: row.content, score: row.score }));
}
