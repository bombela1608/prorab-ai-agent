// Compares the workflow definitions in code with docs/state-machines.md#mvp-transitions, or #pilot-transitions for the
// workflows in PILOT_WORKFLOWS, and fails on a difference:
// status, event and next status of each row, and the number of rows for each status and event.
import { readFileSync } from "node:fs";
import { PILOT_WORKFLOWS, WORKFLOWS } from "@/platform/transitions/definitions";
import { parseMachines } from "@/platform/transitions/table";

export function compareWorkflows(markdown: string): string[] {
  const documented = parseMachines(markdown, PILOT_WORKFLOWS);
  const problems: string[] = [];
  const key = (row: { from: string; event: string; to: string }) => `${row.from} --${row.event}--> ${row.to}`;
  for (const machine of new Set([...documented.keys(), ...WORKFLOWS.keys()])) {
    const docs = documented.get(machine);
    const code = WORKFLOWS.get(machine);
    if (!docs || !code) {
      problems.push(`${machine}: only in ${docs ? "docs/state-machines.md" : "src/platform/transitions/definitions.ts"}`);
      continue;
    }
    if (docs.initial !== code.initial) problems.push(`${machine}: initial status is ${docs.initial} in the docs, ${code.initial} in code`);
    const docsRows = docs.rows.map(key);
    const codeRows = code.rows.map(key);
    for (const row of docsRows) if (!codeRows.includes(row)) problems.push(`${machine}: only in the docs: ${row}`);
    for (const row of codeRows) if (!docsRows.includes(row)) problems.push(`${machine}: only in code: ${row}`);
    const count = (rows: { from: string; event: string }[]) =>
      rows.reduce((map, row) => map.set(`${row.from} ${row.event}`, (map.get(`${row.from} ${row.event}`) ?? 0) + 1), new Map<string, number>());
    const docsCount = count(docs.rows);
    for (const [pair, number] of count(code.rows)) {
      if (docsCount.get(pair) !== undefined && docsCount.get(pair) !== number) {
        problems.push(`${machine}: ${docsCount.get(pair)} rows for ${pair} in the docs, ${number} in code`);
      }
    }
  }
  return problems;
}

if (process.argv[1]?.endsWith("check-transitions.ts")) {
  const problems = compareWorkflows(readFileSync("docs/state-machines.md", "utf8"));
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem);
    console.error("The workflows in code differ from docs/state-machines.md#mvp-transitions and #pilot-transitions.");
    process.exit(1);
  }
  console.log(`Workflows: ${WORKFLOWS.size} agree with docs/state-machines.md.`);
}
