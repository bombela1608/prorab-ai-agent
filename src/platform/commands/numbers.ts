import { newId } from "@/platform/ids";
import type { CommandScope } from "./index";

// Numbers of documents that people read, such as SO-1 and INV-1: document_sequence in
// docs/data-model/15-shared-infrastructure.md#document_sequence.

/** A kind of document_sequence and the prefix of its numbers. */
export interface NumberSeries {
  kind: string;
  prefix: string;
}

/**
 * The next number of a series, per company. The row of the sequence stays locked until the transaction ends, so numbers
 * never repeat; a transaction that fails gives its number back, so there are no gaps.
 * Cost: one insert or update of one row, which waits for other transactions that take a number of the same series.
 */
export async function nextNumber(scope: CommandScope, series: NumberSeries): Promise<string> {
  const rows = await scope.tx.$queryRaw<{ value: bigint }[]>`
    insert into document_sequence (id, tenant_id, kind, prefix, next_value, created_at, updated_at)
    values (${newId()}::uuid, ${scope.tenantId}::uuid, ${series.kind}, ${series.prefix}, 2, ${scope.now}, ${scope.now})
    on conflict (tenant_id, kind) do update set next_value = document_sequence.next_value + 1, updated_at = excluded.updated_at
    returning next_value - 1 as value`;
  return `${series.prefix}${rows[0].value}`;
}
