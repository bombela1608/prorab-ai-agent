import { z } from "zod";
import { checkPendingFile } from "@/modules/files/commands";
import { IMPORT_TYPE } from "@/modules/files/rules";
import { defineCommand, ok, refused, type CommandResult } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { eventBus } from "@/platform/events";
import { isUuid, newId } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { IMPORT_MAX_BYTES } from "./parse";
import { mappingProblems } from "./rows";

// The start of a customer import: PILOT-B9 in docs/milestones/pilot/backend.md. The worker does the rest (./job).

/** The event after which the worker imports the rows of a job. */
export const IMPORT_STARTED = "import_job.started";

const actorId = (value: string | null) => (value && isUuid(value) ? value : null);

/**
 * Starts the import of customers from an uploaded CSV file. The file must be the person's own upload of a CSV file of
 * at most IMPORT_MAX_BYTES; its size and first bytes are checked. The mapping names the column of each field and needs
 * one for the name; whether the file has those columns is seen by the worker, which reads the file in a process without
 * database credentials. Needs customer.manage for all customers: a person with the range "own" gets FORBIDDEN. One
 * import runs at a time in a company: a second one gets CONFLICT `import_running`.
 * Cost: one lock of the company's imports, one read of the running import and of the file, the four requests to the
 * file store of checkPendingFile, one insert and one event.
 */
export const startCustomerImport = defineCommand({
  name: "customer.import",
  permission: "customer.manage",
  input: z.object({ fileId: z.uuid(), mapping: z.unknown() }),
  async run(scope, input): Promise<CommandResult<{ id: string }>> {
    const { tx, tenantId, now } = scope;
    if (scopeFilter(scope, "customer.manage").scope !== "ALL") {
      return refused({ code: "FORBIDDEN", message: "Importing customers needs the right to change all customers." });
    }
    const errors: UserError[] = mappingProblems(input.mapping).map((problem) => ({
      code: "VALIDATION",
      reason: problem.reason,
      message: problem.reason === "required" ? "Choose the column of the name." : "This column cannot be used.",
      field: problem.field,
    }));
    const file = await tx.fileObject.findFirst({ where: { id: input.fileId, deletedAt: null } });
    // Only a file that the person uploaded and that nothing uses yet: knowing the id of another file gives nothing.
    const own = file && file.scanState === "pending" && file.uploadedByType === scope.actor.type && file.uploadedById === actorId(scope.actor.id);
    if (!file || !own) errors.push({ code: "VALIDATION", reason: "invalid", message: "No file has this id.", field: ["fileId"] });
    if (errors.length > 0 || !file) return refused(...errors);
    if (file.mimeType !== IMPORT_TYPE || file.sizeBytes > BigInt(IMPORT_MAX_BYTES)) {
      return refused({ code: "GUARD_FAILED", reason: "file_refused", message: "Only a CSV file of up to 5 MB can be imported.", field: ["fileId"] });
    }

    // Starts of one company wait for each other, so two cannot both see no running import.
    await tx.$executeRaw`select pg_advisory_xact_lock(hashtext(${`import_job:${tenantId}`}))`;
    if ((await tx.importJob.count({ where: { finishedAt: null } })) > 0) {
      return refused({ code: "CONFLICT", reason: "import_running", message: "Another import has not finished." });
    }
    const checked = await checkPendingFile(scope, file, IMPORT_TYPE);
    if (checked === "not_ready") return refused({ code: "GUARD_FAILED", reason: "file_not_ready", message: "The file is not uploaded.", field: ["fileId"] });
    if (checked === "not_matching") return refused({ code: "GUARD_FAILED", reason: "file_refused", message: "The file is not a CSV file.", field: ["fileId"] });
    // The file stays while its import is kept, so the report can name the rows of the file.
    await tx.fileObject.update({ where: { id: file.id }, data: { retentionUntil: null } });
    const jobId = newId();
    await tx.importJob.create({ data: { id: jobId, tenantId, kind: "customer", fileId: file.id, mapping: input.mapping as object, createdAt: now, updatedAt: now } });
    await eventBus().publish(tx, {
      id: newId(),
      type: IMPORT_STARTED,
      tenantId,
      occurredAt: now,
      entity: { type: "import_job", id: jobId },
      // The member who started it writes the notes of the rows.
      data: { membershipId: scope.actor.type === "member" ? scope.actor.id : null },
    });
    return ok({ id: jobId });
  },
});
