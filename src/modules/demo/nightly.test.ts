import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { createDatabase } from "@/platform/db";
import type { EventBus } from "@/platform/events";
import { createFakeEventBus } from "@/platform/events/fake";
import { holdDemoAddress } from "../../../test/demo";

// The build of the nightly copy runs beside the rounds of the worker (PILOT-B11). It must never hold the round that
// sends the emails of logins, fires timers and starts the events of real companies: the release gate of #631 waited
// for a sign-up email while the worker built the first copy. The build is held here until the test lets it go.
process.env.EVENTS_ADAPTER = "fake";
process.env.ERRORS_ADAPTER = "fake";

const build = vi.hoisted(() => ({ release: () => undefined as void, buses: [] as unknown[] }));
vi.mock("./build", async (original) => ({
  ...(await original<typeof import("./build")>()),
  buildDemoCompany: async ({ bus }: { bus: unknown }) => {
    build.buses.push(bus);
    await new Promise<void>((resolve) => (build.release = resolve));
    throw new Error("The held build ends here");
  },
}));

const { lastNightlyTime, renewDemoCompanyIfDue, runningRenewal } = await import("./copies");

const owner = createDatabase(inject("ownerDatabaseUrl"));
/** Ends the hold of the address `demo`, which other test files use too. */
let releaseDemoAddress: () => Promise<void>;
/** The copy at `demo` before the test, moved away so the worker builds the first copy, and put back after. */
let current: { id: string } | null;
const now = new Date();
const firstCopy = { key: "demo:first-copy", windowStart: lastNightlyTime(now) };

beforeAll(async () => {
  releaseDemoAddress = await holdDemoAddress(inject("ownerDatabaseUrl"));
  current = await owner.tenant.findUnique({ where: { slug: "demo" }, select: { id: true } });
  if (current) await owner.tenant.update({ where: { id: current.id }, data: { slug: `demo-away-${current.id.slice(-8)}` } });
  await owner.rateLimit.deleteMany({ where: firstCopy });
});

afterAll(async () => {
  if (build.buses.length > 0) build.release();
  await runningRenewal();
  await owner.rateLimit.deleteMany({ where: firstCopy });
  if (current) await owner.tenant.update({ where: { id: current.id }, data: { slug: "demo" } });
  await releaseDemoAddress?.();
  await owner.$disconnect();
});

describe("the nightly build in the worker", () => {
  it("starts the build and returns at once, on an event bus of its own", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const own = createFakeEventBus();
    const newBus = vi.fn((): EventBus => own);
    const held = new Promise<"held">((resolve) => setTimeout(() => resolve("held"), 5_000));

    // The round goes on while the build runs: the check returns before the build ends.
    expect(await Promise.race([renewDemoCompanyIfDue(now, newBus), held])).toBe(true);
    expect(runningRenewal()).not.toBeNull();
    expect(newBus).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(build.buses).toHaveLength(1));
    expect(build.buses[0]).toBe(own);

    build.release();
    expect(await runningRenewal()).toMatchObject({ ok: false });
    vi.restoreAllMocks();
  });
});
