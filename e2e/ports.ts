// The ports of the e2e servers: the mock dev server and the production build of the integration stories.
//
// CI always uses 3000 and 3001. Locally a server of another checkout, or one left over from an earlier run, often holds
// these ports, and Playwright then tested that server instead of this checkout. So locally:
// - E2E_MOCK_PORT and E2E_REAL_PORT choose a port. A server that already runs there is used as it is (your own
//   `npm run dev` on 3000, for example).
// - Without them, the run takes 3000 and 3001 when they are free, and any free port when not, and starts its own server.
// playwright.config.ts decides once and writes the ports to the environment, which its workers and servers inherit.
import { execFileSync } from "node:child_process";

export const DEFAULT_MOCK_PORT = 3000;
export const DEFAULT_REAL_PORT = 3001;

export interface Ports {
  mock: number;
  real: number;
  /** Whether a server that already listens on the port is used as it is. */
  reuse: boolean;
}

/** Set by playwright.config.ts when it chose the ports itself, so a second reading does not take them for a choice. */
const CHOSEN = "E2E_PORTS_CHOSEN";

function portOf(name: string, value: string | undefined): number | undefined {
  if (value === undefined || value === "") return undefined;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error(`${name} must be a port from 1 to 65535, not "${value}".`);
  return port;
}

/**
 * The ports of a run. `free(port)` answers whether nobody listens on the port, `anyFree(taken)` gives a free port not
 * in `taken`.
 */
export function choosePorts(env: Record<string, string | undefined>, free: (port: number) => boolean, anyFree: (taken: number[]) => number): Ports {
  if (env.CI) return { mock: DEFAULT_MOCK_PORT, real: DEFAULT_REAL_PORT, reuse: false };
  const mock = portOf("E2E_MOCK_PORT", env.E2E_MOCK_PORT);
  const real = portOf("E2E_REAL_PORT", env.E2E_REAL_PORT);
  if (mock !== undefined && real !== undefined) return { mock, real, reuse: env[CHOSEN] !== "1" };
  if (mock !== undefined || real !== undefined) throw new Error("Set both E2E_MOCK_PORT and E2E_REAL_PORT, or neither.");
  const pick = (preferred: number, taken: number[]) => (free(preferred) && !taken.includes(preferred) ? preferred : anyFree([...taken, preferred]));
  const chosenMock = pick(DEFAULT_MOCK_PORT, []);
  return { mock: chosenMock, real: pick(DEFAULT_REAL_PORT, [chosenMock]), reuse: false };
}

/**
 * Asks the system in a child process, as the config of Playwright is read synchronously. It listens like `next start`
 * (all addresses, IPv6 and IPv4), so a port that any server holds counts as taken.
 */
const PROBE = `
const net = require("node:net");
const port = Number(process.argv[1]);
const server = net.createServer();
server.once("error", () => process.stdout.write("taken"));
server.listen(port, () => { process.stdout.write(String(server.address().port)); server.close(); });
`;

function probe(port: number): string {
  return execFileSync(process.execPath, ["-e", PROBE, String(port)], { encoding: "utf8" });
}

export function isFree(port: number): boolean {
  return probe(port) === String(port);
}

export function anyFreePort(taken: number[]): number {
  for (let attempt = 0; attempt < 10; attempt++) {
    const port = Number(probe(0));
    if (!taken.includes(port)) return port;
  }
  throw new Error("Found no free port.");
}

/** Chooses the ports once per run and keeps them in the environment. Only playwright.config.ts calls it. */
export function settlePorts(env: NodeJS.ProcessEnv = process.env): Ports {
  const ports = choosePorts(env, isFree, anyFreePort);
  if (!env.CI && !env.E2E_MOCK_PORT && !env.E2E_REAL_PORT) env[CHOSEN] = "1";
  env.E2E_MOCK_PORT = String(ports.mock);
  env.E2E_REAL_PORT = String(ports.real);
  return ports;
}

const port = (name: string, fallback: number) => portOf(name, process.env[name]) ?? fallback;

/** The mock dev server, for specs and the warm-up. Read after playwright.config.ts settled the ports. */
export const MOCK_URL = `http://localhost:${port("E2E_MOCK_PORT", DEFAULT_MOCK_PORT)}`;
/** The production build of the integration stories. */
export const REAL_URL = `http://localhost:${port("E2E_REAL_PORT", DEFAULT_REAL_PORT)}`;
/** The widget host of the production build. */
export const REAL_WIDGET_URL = `http://widget.localhost:${port("E2E_REAL_PORT", DEFAULT_REAL_PORT)}`;
