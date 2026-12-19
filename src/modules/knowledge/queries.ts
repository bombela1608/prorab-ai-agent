import { fileOf } from "@/modules/files";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { AppError } from "@/platform/errors";
import { isUuid } from "@/platform/ids";
import { withTenant } from "@/platform/tenancy";
import { AUDIENCES, type Audience } from "./rules";
import { searchKnowledge } from "./search";

// Reads of documents for AI for docs/api/graphql/staff/02-pilot.graphql (PILOT-B2).

const MAX_PAGE = 100;
const DEFAULT_PAGE = 50;

const include = { versions: { include: { file: true, _count: { select: { chunks: true } } }, orderBy: { versionNo: "desc" as const } } };

type DocumentRow = NonNullable<Awaited<ReturnType<typeof documentRow>>>;

const documentRow = (tx: Transaction, id: string) => tx.knowledgeDocument.findUnique({ where: { id }, include });

/** A document with its versions, newest first, in the shape of the schema. `current` is the published version. */
function documentOf(row: DocumentRow, context: RequestContext) {
  const versions = row.versions.map((version) => ({
    id: version.id,
    createdAt: version.createdAt,
    updatedAt: version.updatedAt,
    version: version.version,
    file: fileOf(version.file, context),
    status: version.status.toUpperCase(),
    error: version.error,
    chunkCount: version._count.chunks,
  }));
  return {
    id: row.id,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    version: row.version,
    title: row.title,
    audience: row.audience.toUpperCase(),
    current: versions.find((version) => version.id === row.currentVersionId) ?? null,
    versions,
  };
}

/** One document by id, or null. */
export async function documentById(context: RequestContext, id: string) {
  if (!isUuid(id)) return null;
  return withTenant(context.tenantId, async (tx) => {
    const row = await documentRow(tx, id);
    return row ? documentOf(row, context) : null;
  });
}

/** The version of a document by the id of the version, or null. */
export async function versionById(context: RequestContext, id: string) {
  if (!isUuid(id)) return null;
  return withTenant(context.tenantId, async (tx) => {
    const version = await tx.knowledgeDocumentVersion.findUnique({ where: { id }, select: { documentId: true } });
    const row = version && (await documentRow(tx, version.documentId));
    return row ? (documentOf(row, context).versions.find((entry) => entry.id === id) ?? null) : null;
  });
}

const audienceOf = (value: unknown): Audience | null => {
  const audience = typeof value === "string" ? value.toLowerCase() : null;
  return audience && (AUDIENCES as readonly string[]).includes(audience) ? (audience as Audience) : null;
};

/** `knowledgeDocuments`: documents by title, with a filter on the title and the audience. */
export async function readDocuments(context: RequestContext, args: { search?: string | null; audience?: string | null; first?: number | null; after?: string | null }) {
  const first = Math.min(Math.max(Number(args.first ?? DEFAULT_PAGE), 0), MAX_PAGE);
  if (args.after != null && !isUuid(String(args.after))) throw new AppError("VALIDATION", "The cursor is not valid.");
  const after = args.after == null ? null : String(args.after);
  const search = args.search?.trim();
  const audience = audienceOf(args.audience);
  const where = { ...(search ? { title: { contains: search, mode: "insensitive" as const } } : {}), ...(audience ? { audience } : {}) };
  return withTenant(context.tenantId, async (tx) => {
    const rows = await tx.knowledgeDocument.findMany({
      where,
      include,
      orderBy: [{ title: "asc" }, { id: "asc" }],
      take: first + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const nodes = rows.slice(0, first).map((row) => documentOf(row, context));
    return { nodes, pageInfo: { hasNextPage: rows.length > first, endCursor: nodes.at(-1)?.id ?? null }, totalCount: await tx.knowledgeDocument.count({ where }) };
  });
}

/** `knowledgeSearch`: the best passages for a question, as a customer conversation or a staff member would get them. */
export async function readSearch(context: RequestContext, args: { query: string; audience: string }) {
  const audience = audienceOf(args.audience);
  if (!audience) throw new AppError("VALIDATION", "The audience is not valid.");
  const citations = await searchKnowledge(context.tenantId, args.query, audience);
  return citations.map((citation) => ({ documentTitle: citation.documentTitle, excerpt: citation.excerpt, score: citation.score }));
}
