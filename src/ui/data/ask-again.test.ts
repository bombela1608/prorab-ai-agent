import { describe, expect, it } from "vitest";
import { askAgainWhileOut } from "./ask-again";

function deferred() {
  let resolve: (value: number) => void = () => undefined;
  const promise = new Promise<number>((done) => (resolve = done));
  return { promise, resolve };
}

const settle = () => new Promise((done) => setTimeout(done, 0));

describe("asking again while a run is out", () => {
  it("asks once more after the run that was out when the call came, and keeps its answer last", async () => {
    const runs: ReturnType<typeof deferred>[] = [];
    const taken: number[] = [];
    const recount = askAgainWhileOut(
      () => {
        const run = deferred();
        runs.push(run);
        return run.promise;
      },
      (answer) => taken.push(answer),
    );
    recount();
    recount();
    recount();
    expect(runs).toHaveLength(1);
    runs[0].resolve(5);
    await settle();
    expect(runs).toHaveLength(2);
    runs[1].resolve(4);
    await settle();
    expect(runs).toHaveLength(2);
    expect(taken).toEqual([5, 4]);
  });

  it("goes on after a run that failed", async () => {
    let calls = 0;
    const recount = askAgainWhileOut(
      () => (++calls === 1 ? Promise.reject(new Error("offline")) : Promise.resolve(3)),
      () => undefined,
    );
    recount();
    recount();
    await settle();
    expect(calls).toBe(2);
  });
});
