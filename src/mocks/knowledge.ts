import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { GraphQLFieldResolver } from "graphql";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { newId } from "@/platform/ids";
import { nextStatus, parseMachines, type Machine } from "@/platform/transitions/table";
import { mockFile } from "./files";
import type { MockRecord, Store } from "./store";

// The mock of the knowledge of PILOT-B2, for the page of PILOT-F3. It keeps what the page shows: a new file is read for
// a moment and then ready, or failed with a code; staff documents are never found as a customer; withdrawing takes a
// document out of the search at once. Search counts the words of the question in each passage; the real one is
// by meaning and by words.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

export interface KnowledgeDeps {
  storeOf: (tenantId: string) => Store;
  connection: (typename: string, records: MockRecord[], args: Args) => unknown;
}

/** How long the mock reads a new file before it is ready, so the page shows "Being read" first. */
export const MOCK_READING_MS = 1500;
/** A file whose name has this word fails as a scanned PDF without text, so the page and the specs can show a failure. */
export const MOCK_NO_TEXT_WORD = "scanned";
/** Passages that the search returns, as PILOT-B2 does. */
const SEARCH_RESULTS = 8;
/** Words of the question that are shorter than this are not counted, such as "do" and "on". */
const WORD_MIN = 3;
/** Longest title. See "Texts" in the values. */
const TITLE_MAX = 200;

const MINUTE_MS = 60_000;
const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE_MS).toISOString();
const ref = (type: string, id: string) => ({ __ref: type, id });
const error = (code: string, reason: string | null, message: string, field: string[] | null = null) => ({ __typename: "UserError", code, reason, message, field, details: null });

/** Ids of the example documents of alpha, so tests and specs can find them. */
export const MOCK_KNOWLEDGE = {
  prices: "01960000-0000-7000-8000-00000000d001",
  warranty: "01960000-0000-7000-8000-00000000d002",
  handbook: "01960000-0000-7000-8000-00000000d003",
  manual: "01960000-0000-7000-8000-00000000d004",
} as const;

/** The text of the example documents, one passage per entry. */
const PASSAGES: Record<string, string[]> = {
  [MOCK_KNOWLEDGE.prices]: ["Service hours: Monday to Saturday, 8:00 to 18:00. We do not work on Sundays.", "Drain cleaning starts at the price in the list of services."],
  [MOCK_KNOWLEDGE.warranty]: ["Every repair has a warranty of 12 months on parts and work.", "A warranty visit is free if the same part fails again."],
  [MOCK_KNOWLEDGE.handbook]: ["Staff call the office before a visit on Sundays for emergencies.", "Specialists take photos of the work before they leave."],
};

/** Passages of uploaded text files, by document id, read from the content of the file. */
const uploadedPassages = new Map<string, string[]>();

function file(id: string, name: string, mimeType: string): MockRecord {
  return { __typename: "File", id, createdAt: ago(60 * 24 * 7), updatedAt: ago(60 * 24 * 7), version: 1, name, mimeType, size: "48213", scanState: "CLEAN", downloadUrl: null } as MockRecord;
}

function version(id: string, fileId: string, status: string, fields: Partial<MockRecord> = {}): MockRecord {
  const passages = PASSAGES[id.replace(/v$/, "")]?.length ?? 0;
  return { __typename: "KnowledgeVersion", id, createdAt: ago(60 * 24 * 7), updatedAt: ago(60 * 24 * 7), version: 1, file: ref("File", fileId), status, error: null, chunkCount: passages, ...fields } as MockRecord;
}

function documentRecord(id: string, title: string, audience: "CUSTOMER" | "STAFF", versionId: string): MockRecord {
  return { __typename: "KnowledgeDocument", id, createdAt: ago(60 * 24 * 7), updatedAt: ago(60 * 24 * 7), version: 1, title, audience, current: ref("KnowledgeVersion", versionId), versions: [ref("KnowledgeVersion", versionId)] } as MockRecord;
}

/** The example documents of alpha, as on the wireframe: two for customers, one for staff, and one that failed. */
export function knowledgeRecords(): Record<string, MockRecord[]> {
  const rows: [string, string, "CUSTOMER" | "STAFF", string, string, Partial<MockRecord>][] = [
    [MOCK_KNOWLEDGE.prices, "Price list 2026", "CUSTOMER", "price-list-2026.pdf", "PUBLISHED", {}],
    [MOCK_KNOWLEDGE.warranty, "Warranty policy", "CUSTOMER", "warranty.docx", "PUBLISHED", {}],
    [MOCK_KNOWLEDGE.handbook, "Staff handbook", "STAFF", "handbook.md", "PUBLISHED", {}],
    [MOCK_KNOWLEDGE.manual, "Old manual", "CUSTOMER", "old-manual.pdf", "FAILED", { error: "damaged" }],
  ];
  const types: Record<string, string> = { pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", md: "text/markdown" };
  return {
    File: rows.map(([id, , , name]) => file(`${id}f`, name, types[name.split(".").pop()!])),
    KnowledgeVersion: rows.map(([id, , , , status, fields]) => version(`${id}v`, `${id}f`, status, fields)),
    KnowledgeDocument: rows.map(([id, title, audience]) => documentRecord(id, title, audience, `${id}v`)),
  };
}

/** More documents of the demo company (PILOT-B11), each published. Only the demo company has them. */
export function demoKnowledgeRecords(): Record<string, MockRecord[]> {
  const rows: [string, string, string][] = [
    ["Questions customers ask", "questions.md", "text/markdown"],
    ["Payment terms", "payment-terms.md", "text/markdown"],
    ["Emergency service", "emergency.md", "text/markdown"],
    ["Yearly service plan", "service-plan.md", "text/markdown"],
  ];
  const ids = rows.map(() => newId());
  return {
    File: rows.map(([, name, type], index) => file(`${ids[index]}f`, name, type)),
    KnowledgeVersion: rows.map((_row, index) => version(`${ids[index]}v`, `${ids[index]}f`, "PUBLISHED")),
    KnowledgeDocument: rows.map(([title], index) => documentRecord(ids[index], title, "CUSTOMER", `${ids[index]}v`)),
  };
}

const MACHINE = "knowledge_document_version";
let machine: Machine | undefined;

/** The pilot rows of the workflow of a version, from docs/state-machines.md. The MVP catalog of the mock has none. */
function versionMachine(): Machine {
  machine ??= parseMachines(readFileSync(join(process.cwd(), "docs/state-machines.md"), "utf8"), new Set([MACHINE])).get(MACHINE)!;
  return machine;
}

/** Moves a version on by an event of the workflow, as `transition` does on the server. False if the status does not allow it. */
function move(record: MockRecord, event: string): boolean {
  const next = nextStatus(versionMachine(), String(record.status).toLowerCase(), event)?.toUpperCase();
  if (!next) return false;
  Object.assign(record, { status: next, version: Number(record.version) + 1, updatedAt: new Date().toISOString() });
  return true;
}

/** Ends the reading of the versions whose time has come: ready, or failed for a file without text. */
function finishReading(store: Store): void {
  for (const record of store.all("KnowledgeVersion")) {
    if (typeof record.readyAt !== "number" || record.readyAt > Date.now()) continue;
    delete record.readyAt;
    const fileRecord = store.deref(record.file) as MockRecord | null;
    if (record.status === "UPLOADED") move(record, "scan_passed");
    if (String(fileRecord?.name ?? "").toLowerCase().includes(MOCK_NO_TEXT_WORD)) {
      move(record, "indexing_failed");
      record.error = "no_text";
      continue;
    }
    if (move(record, "indexed")) record.chunkCount = Math.max(uploadedPassages.get(String(record.documentId))?.length ?? 1, 1);
  }
}

/** The passages of a document that the search may return now: of its published version only. */
function passagesOf(store: Store, document: MockRecord): string[] {
  const current = store.deref(document.current) as MockRecord | null;
  if (current?.status !== "PUBLISHED") return [];
  return PASSAGES[document.id] ?? uploadedPassages.get(document.id) ?? [];
}

const wordsOf = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= WORD_MIN);

/** The text passages of an uploaded text file, one per paragraph. Other types have none in the mock. */
function readText(fileId: string, mimeType: string): string[] {
  const stored = mockFile(fileId);
  if (!stored || !mimeType.startsWith("text/")) return [];
  return new TextDecoder().decode(stored.content).split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
}

export function knowledgeResolvers(deps: KnowledgeDeps): { Query: Record<string, Resolver>; Mutation: Record<string, Resolver> } {
  return {
    Query: {
      knowledgeDocuments: (_parent, args, context) => {
        const session = allowed(context, "knowledge.read");
        const store = deps.storeOf(session.tenantId);
        finishReading(store);
        const search = typeof args.search === "string" ? args.search.trim().toLowerCase() : "";
        const rows = store
          .all("KnowledgeDocument")
          .filter((document) => (!args.audience || document.audience === args.audience) && (!search || String(document.title).toLowerCase().includes(search)))
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        return deps.connection("KnowledgeDocumentConnection", rows, args);
      },
      knowledgeSearch: (_parent, args, context) => {
        const session = allowed(context, "knowledge.read");
        const store = deps.storeOf(session.tenantId);
        finishReading(store);
        const asked = new Set(wordsOf(String(args.query)));
        if (asked.size === 0) return [];
        // Staff documents are never found as a customer; staff find both.
        const documents = store.all("KnowledgeDocument").filter((document) => args.audience === "STAFF" || document.audience === "CUSTOMER");
        return documents
          .flatMap((document) =>
            passagesOf(store, document).map((excerpt) => {
              const found = wordsOf(excerpt).filter((word) => asked.has(word));
              return { __typename: "Citation", documentTitle: document.title, excerpt, score: Math.round((new Set(found).size / asked.size) * 100) / 100 };
            }),
          )
          .filter((citation) => citation.score > 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, SEARCH_RESULTS);
      },
    },
    Mutation: {
      knowledgeUpload: (_parent, args, context) => {
        const session = allowed(context, "knowledge.manage");
        const store = deps.storeOf(session.tenantId);
        const title = String(args.title).trim();
        if (!title) return { knowledgeDocument: null, errors: [error("VALIDATION", "required", "Enter the title.", ["title"])] };
        if (title.length > TITLE_MAX) return { knowledgeDocument: null, errors: [error("VALIDATION", "too_long", "The title is too long.", ["title"])] };
        const fileRecord = store.get("File", String(args.fileId));
        if (!fileRecord) return { knowledgeDocument: null, errors: [error("VALIDATION", "invalid", "No file has this id.", ["fileId"])] };
        if (!mockFile(fileRecord.id)) return { knowledgeDocument: null, errors: [error("GUARD_FAILED", "file_not_ready", "The file is not uploaded.", ["fileId"])] };
        let document = typeof args.documentId === "string" ? store.get("KnowledgeDocument", args.documentId) : null;
        if (typeof args.documentId === "string" && !document) return { knowledgeDocument: null, errors: [error("NOT_FOUND", null, "No document has this id.", ["documentId"])] };
        if (document && document.audience !== args.audience) {
          return { knowledgeDocument: document, errors: [error("VALIDATION", "invalid", "The audience of a document cannot change.", ["audience"])] };
        }
        const now = new Date().toISOString();
        document ??= store.put({ __typename: "KnowledgeDocument", id: newId(), createdAt: now, updatedAt: now, version: 1, title, audience: args.audience, current: null, versions: [] });
        Object.assign(fileRecord, { scanState: "CLEAN" });
        const versionRecord = store.put({
          __typename: "KnowledgeVersion",
          id: newId(),
          createdAt: now,
          updatedAt: now,
          version: 1,
          file: ref("File", fileRecord.id),
          status: "UPLOADED",
          error: null,
          chunkCount: 0,
          documentId: document.id,
          readyAt: Date.now() + MOCK_READING_MS,
        });
        uploadedPassages.set(document.id, readText(fileRecord.id, String(fileRecord.mimeType)));
        // The old version stays in search until the new one is ready; the mock shows the new one at once.
        Object.assign(document, { title, current: ref("KnowledgeVersion", versionRecord.id), versions: [ref("KnowledgeVersion", versionRecord.id), ...(document.versions as unknown[])], updatedAt: now });
        return { knowledgeDocument: document, errors: [] };
      },
      knowledgeWithdraw: (_parent, args, context) => versionChange(deps, context, String(args.versionId), "withdrawn"),
      knowledgeRetry: (_parent, args, context) => {
        const result = versionChange(deps, context, String(args.versionId), "retried");
        if (result.knowledgeVersion && result.errors.length === 0) Object.assign(result.knowledgeVersion, { error: null, readyAt: Date.now() + MOCK_READING_MS });
        return result;
      },
    },
  };
}

/** Sends an event to a version: the version with its new status, or INVALID_TRANSITION. */
function versionChange(deps: KnowledgeDeps, context: GraphQLContext, versionId: string, event: string) {
  const session = allowed(context, "knowledge.manage");
  const store = deps.storeOf(session.tenantId);
  const record = store.get("KnowledgeVersion", versionId);
  if (!record) return { knowledgeVersion: null, errors: [error("NOT_FOUND", null, "No version has this id.", ["versionId"])] };
  if (!move(record, event)) {
    return { knowledgeVersion: record, errors: [error("INVALID_TRANSITION", null, `The event ${event} is not allowed in the status ${String(record.status).toLowerCase()}.`)] };
  }
  return { knowledgeVersion: record, errors: [] };
}
