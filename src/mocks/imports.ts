import type { GraphQLFieldResolver } from "graphql";
import { IMPORT_MAX_BYTES, readImportFile } from "@/modules/crm/import/parse";
import { importReport, type ReportReason } from "@/modules/crm/import/report";
import { checkRow, mappingProblems, resolveMapping } from "@/modules/crm/import/rows";
import { normalContact } from "@/modules/crm/rules";
import { IMPORT_TYPE } from "@/modules/files/rules";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { newId } from "@/platform/ids";
import { addMockFile, claimMockUpload, mockFile } from "./files";
import type { MockActor } from "./leads";
import type { MockRecord, Store } from "./store";

// The mock of the customer import of PILOT-B9 for the pages of PILOT-F7. It keeps the rules that the pages show: the
// mapping needs a column for the name; only a CSV upload of the person, up to 5 MB; one import at a time; a person with
// the range "own" may not import; a row whose phone or email a customer already has is known and changes nothing; the
// report lists each refused and known row. It reads the file with the same functions as the worker.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

export interface ImportDeps {
  storeOf: (tenantId: string) => Store;
  actorOf: (context: GraphQLContext) => MockActor;
  ownOnly: (context: GraphQLContext, permission: string) => boolean;
  countryOf: (tenantId: string) => string;
}

/** The name of the report that the person downloads. */
const REPORT_NAME = "import-report.csv";

const error = (code: string, reason: string | null, message: string, field: string[] | null = null) => ({ __typename: "UserError", code, reason, message, field, details: null });
const nowIso = () => new Date().toISOString();

/** The phones and emails of the active customers, as they are compared. */
function knownContacts(store: Store, country: string): Set<string> {
  const known = new Set<string>();
  for (const customer of store.all("Customer")) {
    if (customer.archivedAt) continue;
    for (const contact of (customer.contacts as { kind: string; value: string }[] | undefined) ?? []) {
      const value = normalContact(contact.kind.toLowerCase(), contact.value, country);
      if (value) known.add(`${contact.kind.toLowerCase()}:${value}`);
    }
  }
  return known;
}

export function importResolvers(deps: ImportDeps): { Query: Record<string, Resolver>; Mutation: Record<string, Resolver> } {
  /** Imports the rows of the file into the store and finishes the job with its counts and report. */
  function run(store: Store, request: Request, job: MockRecord, content: Uint8Array, mapping: unknown, country: string, actor: MockActor) {
    const read = readImportFile(content);
    const resolved = read.ok ? resolveMapping(read.file.header, mapping, "empty") : null;
    if (!read.ok || !resolved?.ok) {
      const reason: ReportReason = read.ok ? "file_refused" : read.problem.reason;
      const report = addMockFile(store, request, REPORT_NAME, IMPORT_TYPE, importReport([], [{ line: 0, reason, cells: [] }]));
      Object.assign(job, { reportFile: report, finishedAt: nowIso(), updatedAt: nowIso(), version: Number(job.version) + 1 });
      return;
    }
    const { header, rows } = read.file;
    const known = knownContacts(store, country);
    const reported: { line: number; reason: ReportReason; cells: string[] }[] = [];
    let imported = 0;
    for (const row of rows) {
      const result = checkRow(row.cells, resolved.columns, country);
      if (!result.ok) {
        reported.push({ line: row.line, reason: result.reason, cells: row.cells });
        continue;
      }
      const { customer } = result;
      const keys = [customer.phone ? `phone:${customer.phone}` : null, customer.email ? `email:${customer.email}` : null].filter((key) => key !== null);
      if (keys.some((key) => known.has(key))) {
        reported.push({ line: row.line, reason: "known", cells: row.cells });
        continue;
      }
      keys.forEach((key) => known.add(key));
      const now = nowIso();
      const zero = { __typename: "Money", amount: "0", currency: "USD" };
      const contacts = [
        ...(customer.phone ? [{ __typename: "CustomerContact", id: newId(), name: null, kind: "PHONE", value: customer.phone, isPrimary: true }] : []),
        ...(customer.email ? [{ __typename: "CustomerContact", id: newId(), name: null, kind: "EMAIL", value: customer.email, isPrimary: true }] : []),
      ];
      const addresses = customer.address
        ? [{ __typename: "CustomerAddress", id: newId(), label: null, address: { __typename: "Address", latitude: null, longitude: null, ...customer.address }, accessNotes: customer.accessNote }]
        : [];
      const created = store.put({
        __typename: "Customer",
        id: newId(),
        createdAt: now,
        updatedAt: now,
        version: 1,
        kind: customer.kind,
        displayName: customer.displayName,
        locale: customer.language,
        contacts,
        addresses,
        owner: null,
        custom: {},
        balance: zero,
        lifetimeValue: zero,
      });
      const notes = [customer.note, customer.address ? null : customer.accessNote].filter((note) => note !== null);
      for (const body of notes) store.put({
          __typename: "Note",
          id: newId(),
          createdAt: now,
          updatedAt: now,
          version: 1,
          subject: { __typename: "Subject", type: "CUSTOMER", id: created.id, label: customer.displayName },
          body,
          author: { __typename: "Actor", ...actor },
        });
      imported += 1;
    }
    const report = reported.length > 0 ? addMockFile(store, request, REPORT_NAME, IMPORT_TYPE, importReport(header, reported, resolved.columns.phone)) : null;
    Object.assign(job, {
      processed: rows.length,
      imported,
      known: reported.filter((row) => row.reason === "known").length,
      rejected: reported.filter((row) => row.reason !== "known").length,
      reportFile: report,
      finishedAt: nowIso(),
      updatedAt: nowIso(),
      version: Number(job.version) + 1,
    });
  }

  return {
    Query: {
      importJob: (_parent, args, context) => {
        const session = allowed(context, "customer.read");
        return deps.storeOf(session.tenantId).get("ImportJob", String(args.id)) ?? null;
      },
    },
    Mutation: {
      customerImport: (_parent, args, context) => {
        const session = allowed(context, "customer.manage");
        if (deps.ownOnly(context, "customer.manage")) return { importJob: null, errors: [error("FORBIDDEN", null, "Importing customers needs the right to change all customers.")] };
        const store = deps.storeOf(session.tenantId);
        const errors = mappingProblems(args.mapping).map((problem) =>
          error("VALIDATION", problem.reason, problem.reason === "required" ? "Choose the column of the name." : "This column cannot be used.", problem.field),
        );
        const fileId = String(args.fileId);
        const file = store.get("File", fileId);
        if (!file || file.scanState !== "PENDING") errors.push(error("VALIDATION", "invalid", "No file has this id.", ["fileId"]));
        if (errors.length > 0 || !file) return { importJob: null, errors };
        if (file.mimeType !== IMPORT_TYPE || Number(file.size) > IMPORT_MAX_BYTES) {
          return { importJob: null, errors: [error("GUARD_FAILED", "file_refused", "Only a CSV file of up to 5 MB can be imported.", ["fileId"])] };
        }
        if (store.all("ImportJob").some((job) => !job.finishedAt)) return { importJob: null, errors: [error("CONFLICT", "import_running", "Another import has not finished.")] };
        const claimed = claimMockUpload(store, context.request, fileId, IMPORT_TYPE);
        if (claimed === "not_ready") return { importJob: null, errors: [error("GUARD_FAILED", "file_not_ready", "The file is not uploaded.", ["fileId"])] };
        if (claimed !== "ok") return { importJob: null, errors: [error("GUARD_FAILED", "file_refused", "The file is not a CSV file.", ["fileId"])] };
        const content = mockFile(fileId)!.content;
        const read = readImportFile(content);
        const now = nowIso();
        const job = store.put({
          __typename: "ImportJob",
          id: newId(),
          createdAt: now,
          updatedAt: now,
          version: 1,
          kind: "customers",
          total: read.ok ? read.file.rows.length : 0,
          processed: 0,
          imported: 0,
          known: 0,
          rejected: 0,
          reportFile: null,
          finishedAt: null,
        });
        run(store, context.request, job, content, args.mapping, deps.countryOf(session.tenantId), deps.actorOf(context));
        return { importJob: job, errors: [] };
      },
    },
  };
}
