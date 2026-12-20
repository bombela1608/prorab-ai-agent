import type { GraphQLFieldResolver } from "graphql";
import { contentMatches, FILE_MAX_BYTES, isFileType, UPLOAD_TYPES } from "@/modules/files/rules";
import { config } from "@/platform/config";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { newId } from "@/platform/ids";
import type { MockRecord, Store } from "./store";
import { MINUTE_MS } from "@/platform/time/units";

// Uploads of the mock (MVP-F8): files go to /mock/files/{id} in this process, and attaching one checks its size and
// first bytes as the server does (MVP-B8).

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

/** The host of the requests a page makes in the same process, which no browser can reach. */
const INTERNAL_HOST = "internal";

/**
 * The address that takes and gives the content of a mock file. Links are whole addresses, as the URL scalar wants.
 * They point at the server that took the request, so a dev server on another port than APP_URL still takes the upload
 * (#230); a request made in the same process falls back to APP_URL.
 */
export function mockFileUrl(request: Request, fileId: string): string {
  const url = new URL(request.url);
  const origin = url.hostname === INTERNAL_HOST ? config().APP_URL : url.origin;
  return `${origin}/mock/files/${fileId}`;
}
/** How long an upload link of the mock works, as UPLOAD_LINK_MINUTES of the file store. */
const UPLOAD_MINUTES = 15;

/** Content of uploaded files, by id. The process keeps them until it ends. */
const contents = new Map<string, { content: Uint8Array; mimeType: string }>();

export function putMockFile(fileId: string, content: Uint8Array, mimeType: string): boolean {
  if (!pending.has(fileId) || pending.get(fileId) !== mimeType) return false;
  contents.set(fileId, { content, mimeType });
  return true;
}

export function mockFile(fileId: string) {
  return contents.get(fileId) ?? null;
}

/** Files described by uploadCreate and their declared type, until they are attached. */
const pending = new Map<string, string>();

interface FileDeps {
  storeOf: (tenantId: string) => Store;
  actorOf: (context: GraphQLContext) => { type: string; id: string; name: string };
}

const error = (code: string, reason: string | null, message: string, field: string[] | null = null) => ({ __typename: "UserError", code, reason, message, field, details: null });
const nowIso = () => new Date().toISOString();

export function fileResolvers(deps: FileDeps): { Mutation: Record<string, Resolver> } {
  return {
    Mutation: {
      uploadCreate: (_parent, args, context) => {
        const session = allowed(context, "file.manage");
        const mimeType = String(args.mimeType);
        const size = Number(args.size);
        if (!UPLOAD_TYPES.includes(mimeType) || size <= 0 || size > FILE_MAX_BYTES) return { uploadTicket: null, errors: [error("GUARD_FAILED", "file_refused", "The file is not allowed.")] };
        const id = newId();
        deps.storeOf(session.tenantId).put({
          __typename: "File",
          id,
          createdAt: nowIso(),
          updatedAt: nowIso(),
          version: 1,
          name: String(args.name).trim(),
          mimeType,
          size: String(size),
          scanState: "PENDING",
          downloadUrl: null,
        });
        pending.set(id, mimeType);
        return {
          uploadTicket: {
            fileId: id,
            uploadUrl: mockFileUrl(context.request, id),
            headers: { "Content-Type": mimeType },
            expiresAt: new Date(Date.now() + UPLOAD_MINUTES * MINUTE_MS).toISOString(),
          },
          errors: [],
        };
      },
      attachmentAdd: (_parent, args, context) => {
        const session = allowed(context, "file.manage");
        const store = deps.storeOf(session.tenantId);
        const file = store.get("File", String(args.fileId));
        if (!file) return { attachment: null, errors: [error("VALIDATION", "invalid", "No file has this id.", ["fileId"])] };
        // Word, text and Markdown files are for documents for AI only (#210).
        if (!isFileType(String(file.mimeType))) return { attachment: null, errors: [error("GUARD_FAILED", "file_refused", "Only PDF and pictures can be attached to a record.", ["fileId"])] };
        const subject = args.subject as { type: string; id: string };
        const record = subject.type === "SALES_ORDER" ? store.get("SalesOrder", subject.id) : null;
        if (!record) return { attachment: null, errors: [error("NOT_FOUND", null, "No record has this id.", ["subject", "id"])] };
        if (file.scanState === "PENDING") {
          const stored = contents.get(file.id);
          if (!stored) return { attachment: null, errors: [error("GUARD_FAILED", "file_not_ready", "The file is not uploaded.", ["fileId"])] };
          const type = String(file.mimeType);
          if (String(stored.content.length) !== file.size || !isFileType(type) || !contentMatches(type, stored.content)) {
            return { attachment: null, errors: [error("GUARD_FAILED", "file_refused", "The content does not match the type of the file.", ["fileId"])] };
          }
          Object.assign(file, { scanState: "CLEAN", downloadUrl: mockFileUrl(context.request, file.id) });
          pending.delete(file.id);
        }
        const attachment: MockRecord = store.put({
          __typename: "Attachment",
          id: newId(),
          createdAt: nowIso(),
          updatedAt: nowIso(),
          version: 1,
          file,
          subject: { __typename: "Subject", type: subject.type, id: subject.id, label: String(record.number) },
          visibility: "INTERNAL",
          addedBy: { __typename: "Actor", ...deps.actorOf(context) },
        });
        return { attachment, errors: [] };
      },
      attachmentRemove: (_parent, args, context) => {
        const session = allowed(context, "file.manage");
        const store = deps.storeOf(session.tenantId);
        const attachment = store.get("Attachment", String(args.id));
        if (!attachment) return { deletedId: null, errors: [error("NOT_FOUND", null, "No attachment has this id.", ["id"])] };
        store.remove("Attachment", attachment.id);
        return { deletedId: attachment.id, errors: [] };
      },
    },
  };
}

/**
 * Takes an upload of the person for a command that uses it, as checkPendingFile does on the server: the content must be
 * there, of the declared size and type. The file is then clean and can be downloaded.
 */
export function claimMockUpload(store: Store, request: Request, fileId: string, type: string): "ok" | "missing" | "not_ready" | "not_matching" {
  const file = store.get("File", fileId);
  if (!file || file.scanState !== "PENDING" || file.mimeType !== type) return "missing";
  const stored = contents.get(fileId);
  if (!stored) return "not_ready";
  if (String(stored.content.length) !== file.size || !contentMatches(type as Parameters<typeof contentMatches>[0], stored.content)) return "not_matching";
  Object.assign(file, { scanState: "CLEAN", downloadUrl: mockFileUrl(request, fileId) });
  pending.delete(fileId);
  return "ok";
}

/** A file that the mock makes itself, such as the report of an import, ready to download. */
export function addMockFile(store: Store, request: Request, name: string, mimeType: string, content: Uint8Array): MockRecord {
  const id = newId();
  contents.set(id, { content, mimeType });
  return store.put({
    __typename: "File",
    id,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    version: 1,
    name,
    mimeType,
    size: String(content.length),
    scanState: "CLEAN",
    downloadUrl: mockFileUrl(request, id),
  });
}
