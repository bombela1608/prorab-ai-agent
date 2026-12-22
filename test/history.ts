import type { Prisma } from "@/generated/prisma/client";
import type { Database } from "@/platform/db";
import { newId } from "@/platform/ids";
import { CREATED_EVENT } from "@/platform/transitions";

/** A record with a status that a test writes straight in the database, as the commands would leave it. */
export interface DirectRecord {
  tenantId: string;
  /** The machine of its workflow, such as `sales_order`. */
  entityType: string;
  id: string;
  status: string;
  occurredAt?: Date;
}

/**
 * Writes a record and its `created` history row in one transaction, as every command that creates one does.
 * transitions.test.ts checks over the whole shared database that each such record has exactly one; it runs at the same
 * time as the other files, so a record without its row, even for a moment, makes that check fail at random.
 */
export async function createdWith<T>(owner: Database, record: DirectRecord, write: Prisma.PrismaPromise<T>): Promise<T> {
  const [row] = await owner.$transaction([
    write,
    owner.stateTransition.create({
      data: {
        id: newId(),
        tenantId: record.tenantId,
        entityType: record.entityType,
        entityId: record.id,
        event: CREATED_EVENT,
        toState: record.status,
        actorType: "system",
        eventId: newId(),
        occurredAt: record.occurredAt ?? new Date(),
      },
    }),
  ]);
  return row;
}
