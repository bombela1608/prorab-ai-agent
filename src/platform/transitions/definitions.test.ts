import { describe, expect, it } from "vitest";
import type { CommandScope } from "@/platform/commands";
import { INVOICE, type RecordRow } from "./definitions";

// The guards of balance_changed choose the status of an invoice from its balance and the money of payments on it.
// Without a database: they read the record and that sum.

/** The status after balance_changed. Paid money is the total less the balance unless credit notes lowered it. */
async function statusAfter(from: string, balance: number, total: number, paid = total - balance): Promise<string | null> {
  const record = { id: "invoice-1", status: from, version: 1, balance: BigInt(balance), total: BigInt(total), order_id: null } as unknown as RecordRow;
  const scope = { tx: { paymentAllocation: { aggregate: async () => ({ _sum: { amount: BigInt(paid) } }) } } } as unknown as CommandScope;
  for (const row of INVOICE.rows.filter((entry) => entry.from === from && entry.event === "balance_changed")) {
    if (!row.guard || !(await row.guard({ scope, record, data: {} }))) return row.to;
  }
  return null;
}

describe("the balance of an invoice", () => {
  it("chooses paid, partially paid or open", async () => {
    expect(await statusAfter("open", 0, 1000)).toBe("paid");
    expect(await statusAfter("open", 400, 1000)).toBe("partially_paid");
    expect(await statusAfter("partially_paid", 1000, 1000)).toBe("open");
  });

  // PILOT-B5: a credit note lowers the balance without any payment, so the invoice stays open.
  it("keeps an invoice open when only a credit note lowered its balance", async () => {
    expect(await statusAfter("open", 700, 1000, 0)).toBe("open");
    expect(await statusAfter("paid", 300, 1000, 0)).toBe("open");
    expect(await statusAfter("uncollectible", 300, 1000, 0)).toBe("uncollectible");
    expect(await statusAfter("uncollectible", 0, 1000, 0)).toBe("paid");
  });

  // #137: a balance below zero matched no row, so the payment that caused it rolled back.
  it("counts an overpaid invoice as paid", async () => {
    expect(await statusAfter("open", -100, 1000)).toBe("paid");
    expect(await statusAfter("partially_paid", -100, 1000)).toBe("paid");
  });
});
