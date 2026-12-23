import { createServer, type Server } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { anyFreePort, choosePorts, isFree } from "../e2e/ports";

// Stale servers of other checkouts on 3000 and 3001 made local e2e runs test the wrong code, or fail to start. Locally
// a run takes free ports unless E2E_MOCK_PORT and E2E_REAL_PORT choose them; CI keeps 3000 and 3001.

const allFree = () => true;
const noneFree = () => false;
const next = (start: number) => (taken: number[]) => {
  let port = start;
  while (taken.includes(port)) port += 1;
  return port;
};

describe("the ports of the e2e servers", () => {
  it("are 3000 and 3001 in CI, never reused, whatever runs locally", () => {
    expect(choosePorts({ CI: "true" }, noneFree, next(40_000))).toEqual({ mock: 3000, real: 3001, reuse: false });
  });

  it("are 3000 and 3001 locally when nobody holds them, and the run starts its own servers", () => {
    expect(choosePorts({}, allFree, next(40_000))).toEqual({ mock: 3000, real: 3001, reuse: false });
  });

  it("move to free ports when a stale server holds 3000 or 3001", () => {
    expect(choosePorts({}, (port) => port !== 3001, next(40_000))).toEqual({ mock: 3000, real: 40_000, reuse: false });
    expect(choosePorts({}, noneFree, next(40_000))).toEqual({ mock: 40_000, real: 40_001, reuse: false });
  });

  it("come from E2E_MOCK_PORT and E2E_REAL_PORT, where a running server is used as it is", () => {
    expect(choosePorts({ E2E_MOCK_PORT: "3000", E2E_REAL_PORT: "4001" }, noneFree, next(40_000))).toEqual({ mock: 3000, real: 4001, reuse: true });
    // Chosen by the config itself earlier in the run: still its own servers.
    expect(choosePorts({ E2E_MOCK_PORT: "3000", E2E_REAL_PORT: "4001", E2E_PORTS_CHOSEN: "1" }, noneFree, next(40_000)).reuse).toBe(false);
  });

  it("refuse a wrong port or only one of the two", () => {
    expect(() => choosePorts({ E2E_MOCK_PORT: "abc", E2E_REAL_PORT: "3001" }, allFree, next(40_000))).toThrow(/E2E_MOCK_PORT/);
    expect(() => choosePorts({ E2E_REAL_PORT: "3001" }, allFree, next(40_000))).toThrow(/both/);
  });
});

describe("a free port", () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

  it("is not one that a server listens on", async () => {
    server = createServer();
    const port = await new Promise<number>((done) => server!.listen(0, () => done((server!.address() as { port: number }).port)));
    expect(isFree(port)).toBe(false);
    const free = anyFreePort([port]);
    expect(free).not.toBe(port);
    expect(isFree(free)).toBe(true);
  });
});
