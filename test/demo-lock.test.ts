import { describe, expect, it } from "vitest";
import { takeDemoBuildLock } from "../scripts/demo-lock";

// One build of the demo company at a time: the build after a release (#637) and the nightly build (#644) may start
// in the same minute, and each would retire the unfinished copy of the other.

describe("the lock of the demo build", () => {
  it("lets only one build run, and the next one after the first gives it back", async () => {
    const url = process.env.DATABASE_URL!;
    const first = await takeDemoBuildLock(url);
    expect(first).toBeTypeOf("function");
    try {
      expect(await takeDemoBuildLock(url)).toBeNull();
    } finally {
      await first!();
    }
    const next = await takeDemoBuildLock(url);
    expect(next).toBeTypeOf("function");
    await next!();
  });
});
