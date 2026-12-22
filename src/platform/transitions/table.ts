import { readFileSync } from "node:fs";
import { join } from "node:path";

// The workflows of the MVP as docs/state-machines.md writes them: the rows of each workflow table that the table
// "MVP transitions" lets in. `npm run check` compares the definitions in code with them, and the mock API follows them.

export interface TransitionRow {
  from: string;
  event: string;
  to: string;
}

export interface Machine {
  /** As in @transition(machine: ...), the table of the status column, such as `sales_order`. */
  name: string;
  initial: string;
  /** The statuses of the MVP, in the order of the MVP table. */
  statuses: string[];
  /** The rows of the MVP. With several next statuses for one status and event, the first row comes first. */
  rows: TransitionRow[];
}

const codes = (cell: string) => [...cell.matchAll(/`([a-z_]+)`/g)].map((match) => match[1]);

type Phase = { statuses: string[]; events: string[]; except: TransitionRow[] };

/** The rows of a phase table, such as "MVP transitions": statuses, events and the rows left out, by workflow title. */
function phaseTable(markdown: string, heading: string): Map<string, Phase> {
  const phase = new Map<string, Phase>();
  const table = markdown.split(`### ${heading}`)[1]?.split("\n### ")[0] ?? "";
  for (const line of table.split("\n")) {
    const cells = line.split("|").map((cell) => cell.trim());
    if (cells.length < 6 || !cells[2].includes("`")) continue;
    const except = codes(cells[4]);
    const triples: TransitionRow[] = [];
    for (let index = 0; index + 2 < except.length; index += 3) triples.push({ from: except[index], event: except[index + 1], to: except[index + 2] });
    phase.set(cells[1].toLowerCase(), { statuses: codes(cells[2]), events: codes(cells[3]), except: triples });
  }
  return phase;
}

/**
 * Reads the workflows from the text of docs/state-machines.md: those of the MVP from "MVP transitions", and the
 * workflows named in `pilot` (by machine, such as `conversation`) from "Pilot transitions", which takes their place.
 */
export function parseMachines(markdown: string, pilot: ReadonlySet<string> = new Set()): Map<string, Machine> {
  const mvp = phaseTable(markdown, "MVP transitions");
  const pilotTable = phaseTable(markdown, "Pilot transitions");

  const machines = new Map<string, Machine>();
  for (const section of markdown.split("\n## ").slice(1)) {
    const title = section.split("\n")[0].trim().toLowerCase();
    const column = /Column: `([a-z_]+)\.status`/.exec(section)?.[1];
    const part = column && pilot.has(column) ? pilotTable.get(title) : mvp.get(title);
    if (!part || !column) continue;
    const initial = /Initial state: `([a-z_]+)`/.exec(section)?.[1] ?? part.statuses[0];
    const rows: TransitionRow[] = [];
    for (const line of section.split("\n")) {
      const cells = line.split("|").map((cell) => cell.trim());
      if (cells.length < 6 || !/^`[a-z_]+`$/.test(cells[1]) || !/^`[a-z_]+`$/.test(cells[2])) continue;
      const row = { from: codes(cells[1])[0], event: codes(cells[2])[0], to: codes(cells[4])[0] };
      if (!row.to) continue;
      const inMvp = part.statuses.includes(row.from) && part.statuses.includes(row.to) && part.events.includes(row.event);
      const excepted = part.except.some((e) => e.from === row.from && e.event === row.event && e.to === row.to);
      if (inMvp && !excepted) rows.push(row);
    }
    machines.set(column, { name: column, initial, statuses: part.statuses, rows });
  }
  return machines;
}

let cache: Map<string, Machine> | undefined;

/** The MVP workflows of docs/state-machines.md. */
export function mvpMachines(): Map<string, Machine> {
  cache ??= parseMachines(readFileSync(join(process.cwd(), "docs/state-machines.md"), "utf8"));
  return cache;
}

/** Read once for each list of pilot workflows: a single cache would answer a second list with the first. */
const pilotCache = new Map<string, Map<string, Machine>>();

/** The workflows of docs/state-machines.md with these from "Pilot transitions", such as `conversation` for the mock. */
export function pilotMachines(pilot: readonly string[] = ["conversation"]): Map<string, Machine> {
  const key = [...pilot].sort().join(",");
  let machines = pilotCache.get(key);
  if (!machines) pilotCache.set(key, (machines = parseMachines(readFileSync(join(process.cwd(), "docs/state-machines.md"), "utf8"), new Set(pilot))));
  return machines;
}

/** The next status for an event, from the first matching row, or null if the event is not allowed now. */
export function nextStatus(machine: Machine, status: string, event: string): string | null {
  return machine.rows.find((row) => row.from === status && row.event === event)?.to ?? null;
}

/** The events allowed in a status, in table order, without repeats. */
export function eventsFrom(machine: Machine, status: string): string[] {
  return [...new Set(machine.rows.filter((row) => row.from === status).map((row) => row.event))];
}
