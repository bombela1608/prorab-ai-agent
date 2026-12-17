import type { CommandScope } from "@/platform/commands";
import { isUuid, newId } from "@/platform/ids";

// The append-only audit_log of sensitive actions: docs/data-model/02-identity-and-access.md#audit_log.
// app_runtime may add and read entries, not change them. The screen follows in v1.0.

export interface AuditEntry {
  /** What happened, such as `member.role_set`. */
  action: string;
  entityType: string;
  entityId: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
}

/** Writes an entry in the transaction of the command, so it exists exactly when the change does. */
export async function audit(scope: CommandScope, entry: AuditEntry): Promise<void> {
  await scope.tx.auditLog.create({
    data: {
      id: newId(),
      tenantId: scope.tenantId,
      actorType: scope.actor.type,
      actorId: scope.actor.id && isUuid(scope.actor.id) ? scope.actor.id : null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      before: (entry.before ?? undefined) as object | undefined,
      after: (entry.after ?? undefined) as object | undefined,
      requestId: scope.requestId || null,
      createdAt: scope.now,
    },
  });
}
