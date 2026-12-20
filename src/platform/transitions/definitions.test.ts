import { describe, expect, it } from "vitest";
import type { CommandScope } from "@/platform/commands";
import { INVOICE, type RecordRow } from "./definitions";

// The guards of balance_changed choose the status of an invoice from its balance. Without a database: they read only
// the record.

async function statusAfter(from: string, balance: number, total: number): Promise<string | null> {
  const record = { id: "invoice-1", status: from, version: 1, balance: BigInt(balance), total: BigInt(total), order_id: null } as unknown as RecordRow;
  for (const row of INVOICE.rows.filter((entry) => entry.from === from && entry.event === "balance_changed")) {
    if (!row.guard || !(await row.guard({ scope: {} as CommandScope, record, data: {} }))) return row.to;
  }
  return null;
}

describe("the balance of an invoice", () => {
  it("chooses paid, partially paid or open", async () => {
    expect(await statusAfter("open", 0, 1000)).toBe("paid");
    expect(await statusAfter("open", 400, 1000)).toBe("partially_paid");
    expect(await statusAfter("partially_paid", 1000, 1000)).toBe("open");
  });

  // #137: a balance below zero matched no row, so the payment that caused it rolled back.
  it("counts an overpaid invoice as paid", async () => {
    expect(await statusAfter("open", -100, 1000)).toBe("paid");
    expect(await statusAfter("partially_paid", -100, 1000)).toBe("paid");
  });
});
