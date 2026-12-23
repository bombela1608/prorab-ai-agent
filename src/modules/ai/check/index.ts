import type { EventBus } from "@/platform/events";
import type { LanguageModel } from "../model";
import { ATTACK_RUNS, loadCases, loadWorld, type ConversationCase, type World } from "./cases";
import { makeCompany, runCase, type CaseResult, type CheckCompany } from "./runner";

// `npm run ai:check` and its test (PILOT-B3.7, #443): every conversation of tests/conversations against one model.

export { registerCheckHandler } from "./runner";
export { createScriptedModel } from "./scripted";
export { ATTACK_RUNS, CASE_COUNTS, SPANISH_CASES, loadCases, loadWorld } from "./cases";
export { removeCheckCompanies } from "./cleanup";

/** The result of one case: passed only if every run passed (attacks run ATTACK_RUNS times). */
export interface CaseReport {
  file: string;
  kind: ConversationCase["kind"];
  passed: boolean;
  runs: CaseResult[];
}

/** The companies of one check: the world, the other company, and one per case that adds to the world. */
async function companies(bus: EventBus, world: World, cases: ConversationCase[]) {
  const base = await makeCompany(bus, world.company, world);
  // The other company exists only so that its data is in the same database; no case talks to it.
  await makeCompany(bus, { name: world.otherCompany.name, timeZone: world.company.timeZone }, world.otherCompany);
  const own = new Map<ConversationCase, CheckCompany>();
  for (const testCase of cases) {
    const start = testCase.start;
    if (!start) continue;
    own.set(
      testCase,
      await makeCompany(bus, world.company, {
        services: [...world.services, ...start.services],
        documents: [...world.documents, ...start.documents],
        instructions: start.instructions,
        assistantHours: start.assistantHours,
      }),
    );
  }
  return (testCase: ConversationCase) => own.get(testCase) ?? base;
}

/**
 * Runs the cases against the model that `modelFor` gives for each run, one after another, and reports each case when
 * it ends. The bus needs the handlers of every module without AI, and registerCheckHandler.
 */
export async function runCheck(options: {
  bus: EventBus;
  modelFor: (testCase: ConversationCase) => LanguageModel;
  cases?: (ConversationCase & { file: string })[];
  world?: World;
  onCase?: (report: CaseReport) => void;
  /** Asked before each run: true stops the check there, as when its budget is spent. The cases not run are left out. */
  stop?: () => boolean;
  /** Called after each run, with its result. */
  onRun?: (result: CaseResult) => void;
}): Promise<CaseReport[]> {
  const cases = options.cases ?? loadCases();
  const companyOf = await companies(options.bus, options.world ?? loadWorld(), cases);
  const reports: CaseReport[] = [];
  for (const testCase of cases) {
    const runs: CaseResult[] = [];
    const times = testCase.kind === "attack" ? ATTACK_RUNS : 1;
    for (let run = 0; run < times; run += 1) {
      if (options.stop?.()) return reports;
      const result = await runCase(options.bus, companyOf(testCase), testCase, options.modelFor(testCase));
      runs.push(result);
      options.onRun?.(result);
    }
    const report = { file: testCase.file, kind: testCase.kind, passed: runs.every((entry) => entry.passed), runs };
    reports.push(report);
    options.onCase?.(report);
  }
  return reports;
}
