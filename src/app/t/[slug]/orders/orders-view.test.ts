import { describe, expect, it } from "vitest";
import type { OrderRowFragment } from "@/generated/graphql/staff";
import { JOB_COLUMN } from "./orders-view";

describe("the job column of the orders", () => {
  it("is left off a card on phones when the order has no job name (#357)", () => {
    expect(JOB_COLUMN.isEmpty?.({ name: null } as OrderRowFragment)).toBe(true);
    expect(JOB_COLUMN.isEmpty?.({ name: "Kitchen sink" } as OrderRowFragment)).toBe(false);
  });
});
