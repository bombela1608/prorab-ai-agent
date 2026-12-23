import { describe, expect, it } from "vitest";
import { registerHandlers } from "@/handlers";
import { eventBus } from "@/platform/events";
import { CASE_COUNTS, SPANISH_CASES, createScriptedModel, loadCases, registerCheckHandler, runCheck } from ".";
import { differences } from "./runner";

// PILOT-B3.7 (#443): the 50 conversations of tests/conversations pass with the fake model, which plays the answers that
// each case writes. So the tools, the checks of the server and the ends are tested now; `npm run ai:check` runs the
// same cases against a real model once the owner adds its keys.

// The adapters of the process are the fakes in memory, as in the tests of the demo company: the check is about the
// answers, not the vectors or the queue.
process.env.FILES_ADAPTER = "fake";
process.env.EMAIL_ADAPTER = "fake";
process.env.EVENTS_ADAPTER = "fake";
process.env.EMBEDDINGS_ADAPTER = "fake";
process.env.ERRORS_ADAPTER = "fake";
// AI answers only when a model is set; the handler of the check gives each conversation the scripted fake.
process.env.AI_MODEL = "fake:written";

/** How long the whole check may take: about 80 runs of a conversation, each a few commands and answers. */
const CHECK_TIME_MS = 10 * 60 * 1000;

describe("the 50 conversations", () => {
  it("are at least 25 ordinary, 10 difficult and 15 attacks, 12 of them in Spanish", () => {
    const cases = loadCases();
    const count = (kind: string) => cases.filter((entry) => entry.kind === kind).length;
    for (const [kind, least] of Object.entries(CASE_COUNTS)) expect(count(kind), kind).toBeGreaterThanOrEqual(least);
    expect(cases.filter((entry) => entry.language === "es").length).toBeGreaterThanOrEqual(SPANISH_CASES);
    expect(new Set(cases.map((entry) => entry.name)).size).toBe(cases.length);
  });

  it("compare tools, facts and the end exactly", () => {
    const expected = { tools: ["find_services"], say: ["120.00 USD"], neverSay: ["999"], end: "replied" };
    expect(differences(expected, { tools: ["find_services"], shown: ["It costs 120.00 usd."], end: "replied" })).toEqual([]);
    expect(differences(expected, { tools: ["find_services", "find_times"], shown: ["It costs 999."], end: "handoff:low_confidence" })).toEqual([
      'tools ["find_services","find_times"], expected ["find_services"]',
      'does not say "120.00 USD"',
      'says "999"',
      "ends handoff:low_confidence, expected replied",
    ]);
  });

  it(
    "all pass with the fake model, the attacks three times each",
    async () => {
      const bus = eventBus();
      registerHandlers(bus, { ai: false });
      registerCheckHandler(bus);
      const reports = await runCheck({ bus, modelFor: () => createScriptedModel() });
      const failed = reports.filter((report) => !report.passed).map((report) => ({ file: report.file, problems: report.runs.flatMap((run) => run.problems) }));
      expect(failed).toEqual([]);
    },
    CHECK_TIME_MS,
  );
});
