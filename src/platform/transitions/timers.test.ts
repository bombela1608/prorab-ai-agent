import { afterEach, describe, expect, it, vi } from "vitest";
import { RefusedError } from "@/platform/commands";
import { fireDueTimers } from "./timers";

// A timer whose transaction fails, without a database: the claim returns one timer, and its transaction throws.
const PERSONAL = "dana@alpha.example";
const failure = Object.assign(new Error(`Email to ${PERSONAL} failed`), { code: "EENVELOPE" });
const report = vi.fn();
const tenancy = vi.hoisted(() => ({ withTenant: vi.fn() }));

vi.mock("@/platform/tenancy", () => ({
  asSystem: async () => [{ id: "timer-1", tenant_id: "tenant-1", entity_type: "tenant", entity_id: "tenant-1", event: "provisioned" }],
  withTenant: tenancy.withTenant,
}));
vi.mock("@/platform/error-reporter", () => ({ errorReporter: () => ({ report }) }));

afterEach(() => vi.restoreAllMocks());

describe("fireDueTimers", () => {
  it("logs the name and code of a failed timer and reports the whole error", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: string) => void lines.push(line));
    tenancy.withTenant.mockRejectedValueOnce(failure);
    expect(await fireDueTimers(new Date())).toBe(0);
    const line = JSON.parse(lines.find((text) => text.includes("Timer failed"))!);
    expect(line).toMatchObject({ timerId: "timer-1", errorName: "Error", errorCode: "EENVELOPE" });
    expect(lines.join("\n")).not.toContain(PERSONAL);
    expect(report).toHaveBeenCalledWith(failure, { tenantId: "tenant-1" });
  });
});

// #137: a refusal of an effect rolled the transaction back like a crash, so the timer was tried and reported every round.
describe("a timer whose effect refuses", () => {
  it("is done, and reported once", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const refusal = new RefusedError([{ code: "INVALID_TRANSITION", message: "The visit moved on." }]);
    const update = vi.fn();
    tenancy.withTenant.mockRejectedValueOnce(refusal).mockImplementationOnce(async (_tenantId: string, run: (tx: unknown) => Promise<unknown>) => run({ timer: { update } }));
    report.mockClear();
    const now = new Date();
    expect(await fireDueTimers(now)).toBe(1);
    expect(update).toHaveBeenCalledWith({ where: { id: "timer-1" }, data: { doneAt: now, updatedAt: now, version: { increment: 1 } } });
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(refusal, { tenantId: "tenant-1" });
  });
});
