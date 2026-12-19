import { describe, expect, it } from "vitest";
import { allPages, payOrder, spread, type OpenInvoice } from "./payment-model";

const invoice = (id: string, dueAt: string, balance: number): OpenInvoice => ({ id, number: id, dueAt, balance: BigInt(balance) });

describe("a payment over open invoices", () => {
  const invoices = [invoice("new", "2026-07-02", 23_953), invoice("old", "2026-06-20", 12_000), invoice("mid", "2026-06-25", 5_000)];

  // MVP-F9, done when 3: an amount spread over three invoices has the right parts, and their sum is the payment.
  it("goes on the oldest due first, each up to its balance, and the parts add up to the payment", () => {
    const { parts, left } = spread(BigInt(30_000), payOrder(invoices));
    expect([...parts.entries()]).toEqual([
      ["old", BigInt(12_000)],
      ["mid", BigInt(5_000)],
      ["new", BigInt(13_000)],
    ]);
    expect(left).toBe(BigInt(0));
    expect([...parts.values()].reduce((sum, part) => sum + part, BigInt(0))).toBe(BigInt(30_000));
  });

  it("starts with a chosen invoice, and reports what is more than all balances", () => {
    const ordered = payOrder(invoices, "new");
    expect(ordered.map((entry) => entry.id)).toEqual(["new", "old", "mid"]);
    const { parts, left } = spread(BigInt(50_000), ordered);
    expect([...parts.values()]).toEqual([BigInt(23_953), BigInt(12_000), BigInt(5_000)]);
    expect(left).toBe(BigInt(9_047));
  });

  it("gives nothing to later invoices when a smaller amount is enough", () => {
    expect([...spread(BigInt(1_000), payOrder(invoices)).parts.values()]).toEqual([BigInt(1_000), BigInt(0), BigInt(0)]);
  });
});

describe("the open invoices of a customer (#156)", () => {
  it("are all loaded, page by page, so the oldest due gets money first also beyond the first page", async () => {
    const pages: Record<string, { nodes: number[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } }> = {
      start: { nodes: [1, 2], pageInfo: { hasNextPage: true, endCursor: "a" } },
      a: { nodes: [3], pageInfo: { hasNextPage: true, endCursor: "b" } },
      b: { nodes: [4], pageInfo: { hasNextPage: false, endCursor: null } },
    };
    expect(await allPages(async (after) => pages[after ?? "start"])).toEqual([1, 2, 3, 4]);
  });

  it("gives nothing when a page fails, rather than a part that looks whole", async () => {
    expect(await allPages(async (after) => (after ? null : { nodes: [1], pageInfo: { hasNextPage: true, endCursor: "a" } }))).toBeNull();
  });

  it("stops after the most pages it may load", async () => {
    let calls = 0;
    const endless = async () => ({ nodes: [calls++], pageInfo: { hasNextPage: true, endCursor: "x" } });
    expect(await allPages(endless, 3)).toBeNull();
    expect(calls).toBe(3);
  });
});
