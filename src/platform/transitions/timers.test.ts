import { afterEach, describe, expect, it, vi } from "vitest";
import { fireDueTimers } from "./timers";

// A timer whose transaction fails, without a database: the claim returns one timer, and its transaction throws.
const PERSONAL = "dana@alpha.example";
const failure = Object.assign(new Error(`Email to ${PERSONAL} failed`), { code: "EENVELOPE" });
const report = vi.fn();

vi.mock("@/platform/tenancy", () => ({
  asSystem: async () => [{ id: "timer-1", tenant_id: "tenant-1", entity_type: "tenant", entity_id: "tenant-1", event: "provisioned" }],
  withTenant: async () => {
    throw failure;
  },
}));
vi.mock("@/platform/error-reporter", () => ({ errorReporter: () => ({ report }) }));

afterEach(() => vi.restoreAllMocks());

describe("fireDueTimers", () => {
  it("logs the name and code of a failed timer and reports the whole error", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: string) => void lines.push(line));
    expect(await fireDueTimers(new Date())).toBe(0);
    const line = JSON.parse(lines.find((text) => text.includes("Timer failed"))!);
    expect(line).toMatchObject({ timerId: "timer-1", errorName: "Error", errorCode: "EENVELOPE" });
    expect(lines.join("\n")).not.toContain(PERSONAL);
    expect(report).toHaveBeenCalledWith(failure, { tenantId: "tenant-1" });
  });
});
