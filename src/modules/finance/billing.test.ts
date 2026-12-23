import { afterEach, describe, expect, it, vi } from "vitest";
import type { CommandScope } from "@/platform/commands";
import { log } from "@/platform/log";
import { refreshBalance } from "./billing";

// Code review of #314 (#337): money on an invoice beyond its total counts as paid, so it is logged as a warning, not
// hidden. Without a database: a draft has no transition, so only the reads and the saved balance take part.

function scopeOf(total: number, paid: number) {
  const saved: bigint[] = [];
  const tx = {
    invoice: {
      findUniqueOrThrow: async () => ({ total: BigInt(total), status: "draft" }),
      update: async ({ data }: { data: { balance: bigint } }) => saved.push(data.balance),
    },
    paymentAllocation: { aggregate: async () => ({ _sum: { amount: BigInt(paid) } }) },
    creditNote: { aggregate: async () => ({ _sum: { amount: null } }) },
    refund: { aggregate: async () => ({ _sum: { amount: null } }) },
  };
  return { scope: { tx, tenantId: "tenant-1" } as unknown as CommandScope, saved };
}

describe("the balance of an invoice", () => {
  afterEach(() => vi.restoreAllMocks());

  it("is saved, with a warning when more money is on it than its total", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const over = scopeOf(10_000, 12_500);
    await refreshBalance(over.scope, "invoice-1");
    expect(over.saved).toEqual([BigInt(-2_500)]);
    expect(warn).toHaveBeenCalledWith("Invoice overpaid", { tenantId: "tenant-1", invoiceId: "invoice-1", overpaid: "2500" });

    warn.mockClear();
    const exact = scopeOf(10_000, 10_000);
    await refreshBalance(exact.scope, "invoice-1");
    expect(exact.saved).toEqual([BigInt(0)]);
    expect(warn).not.toHaveBeenCalled();
  });
});
