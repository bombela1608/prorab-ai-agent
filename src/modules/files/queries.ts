import { memberNames } from "@/modules/team/queries";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { AppError } from "@/platform/errors";
import { fileStore } from "@/platform/files";
import { isUuid } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { isAttachmentSubject, subjectLabel } from "./subjects";
import { actorName } from "@/platform/transitions/history";

// Reads of files and attachments for docs/api/graphql/staff/01-mvp.graphql (MVP-B8).

const MAX_PAGE = 100;
const DEFAULT_PAGE = 50;

interface FileRow {
  id: string;
  storageKey: string;
  name: string;
  mimeType: string;
  sizeBytes: bigint;
  scanState: string;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

/**
 * A file in the shape of the schema. Only a checked file that is not deleted can be opened; its download link is made
 * only when a query asks for it, and works for 5 minutes.
 */
export function fileOf(row: FileRow, context: RequestContext) {
  const file: Record<string, unknown> = {
    id: row.id,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    version: row.version,
    name: row.name,
    mimeType: row.mimeType,
    size: row.sizeBytes,
    scanState: row.scanState.toUpperCase(),
  };
  let link: Promise<string | null> | null = null;
  Object.defineProperty(file, "downloadUrl", {
    enumerable: true,
    get: () =>
      (link ??=
        row.scanState === "clean" && row.deletedAt === null
          ? fileStore()
              .downloadLink({ key: row.storageKey, fileName: row.name, now: context.now })
              .then((made) => made.url)
          : Promise.resolve(null)),
  });
  return file;
}

/** Attachments in the shape of the schema, with the names of the people who added them. */
export async function attachmentsOf(
  tx: Transaction,
  context: RequestContext,
  rows: {
    id: string;
    subjectType: string;
    subjectId: string;
    visibility: string;
    addedByType: string;
    addedById: string | null;
    createdAt: Date;
    updatedAt: Date;
    version: number;
    file: FileRow;
  }[],
  label: string,
) {
  const names = await memberNames(
    tx,
    rows.map((row) => row.addedById),
  );
  return rows.map((row) => ({
    id: row.id,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    version: row.version,
    file: fileOf(row.file, context),
    subject: { type: row.subjectType.toUpperCase(), id: row.subjectId, label },
    visibility: row.visibility.toUpperCase(),
    addedBy: { type: row.addedByType.toUpperCase(), id: row.addedById, name: (row.addedById && names.get(row.addedById)) || actorName(row.addedByType) },
  }));
}

/** One attachment by id in the shape of the schema, if the person reaches its record. */
export async function attachmentById(tx: Transaction, context: RequestContext, id: string) {
  const row = await tx.attachment.findUnique({ where: { id }, include: { file: true } });
  const type = row?.subjectType.toUpperCase() ?? "";
  if (!row || !isAttachmentSubject(type)) return null;
  const label = await subjectLabel(tx, context, type, row.subjectId);
  return label === null ? null : (await attachmentsOf(tx, context, [row], label))[0];
}

/** `attachments` of a record, newest first. A record outside the range has none. */
export async function readAttachments(context: RequestContext, args: { subject: { type: string; id: string }; first?: number | null; after?: string | null }) {
  scopeFilter(context, "file.read");
  const { type, id } = args.subject;
  const first = Math.min(Math.max(Number(args.first ?? DEFAULT_PAGE), 0), MAX_PAGE);
  if (args.after != null && !isUuid(String(args.after))) throw new AppError("VALIDATION", "The cursor is not valid.");
  const after = args.after == null ? null : String(args.after);
  const empty = { nodes: [], pageInfo: { hasNextPage: false, endCursor: null }, totalCount: 0 };
  if (!isAttachmentSubject(type) || !isUuid(id)) return empty;
  return withTenant(context.tenantId, async (tx) => {
    const label = await subjectLabel(tx, context, type, id);
    if (label === null) return empty;
    const where = { subjectType: type.toLowerCase(), subjectId: id, file: { deletedAt: null } };
    const rows = await tx.attachment.findMany({
      where,
      include: { file: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: first + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const nodes = await attachmentsOf(tx, context, rows.slice(0, first), label);
    return { nodes, pageInfo: { hasNextPage: rows.length > first, endCursor: nodes.at(-1)?.id ?? null }, totalCount: await tx.attachment.count({ where }) };
  });
}
