// `npm run ai:check -- --model <provider>:<model> [--budget <usd>] [--keep]`: runs the conversations of
// tests/conversations against one model and prints the passed cases, the cost per conversation and the response time
// (PILOT-B3, done when 2; #443). With `fake:written` each case plays its own written answers. OpenRouter and Bedrock
// answer `not_connected` until the owner adds their keys, so every case hands over; running them then spends money, so
// it is the owner's decision, and `--budget` caps the whole run.
// The companies of the check are made in the database of .env.local, named ai-check-<id>, and taken out at the end with
// the login of the migrations unless `--keep` is given. The adapters that reach people are the fakes in memory, so no
// email, file or event leaves the process.
import { parseArgs } from "node:util";
import { loadLocalEnvironment } from "./local-environment";

/** The daily cost limit of a check company, in US dollars: above the budget, so the budget is what stops a run. */
const CHECK_COST_LIMIT_USD = 20;
/** The cost of one whole check, in US dollars, unless --budget says otherwise (review of #683): a few runs of 50. */
const CHECK_BUDGET_USD = 2;
const USAGE = "Usage: npm run ai:check -- --model <provider>:<model> [--budget <usd>] [--keep], such as --model fake:written.";

function argumentsOf(): { model: string; budget: number; keep: boolean } {
  const { values } = parseArgs({ options: { model: { type: "string" }, budget: { type: "string" }, keep: { type: "boolean" } } });
  const budget = values.budget === undefined ? CHECK_BUDGET_USD : Number(values.budget);
  if (!values.model || !Number.isFinite(budget) || budget < 0) {
    console.error(USAGE);
    process.exit(2);
  }
  return { model: values.model, budget, keep: values.keep ?? false };
}

async function main() {
  const { model: setting, budget, keep } = argumentsOf();
  loadLocalEnvironment();
  Object.assign(process.env, {
    AI_MODEL: setting,
    AI_DAILY_COST_LIMIT: String(CHECK_COST_LIMIT_USD),
    FILES_ADAPTER: "fake",
    EMAIL_ADAPTER: "fake",
    EVENTS_ADAPTER: "fake",
    EMBEDDINGS_ADAPTER: "fake",
    ERRORS_ADAPTER: "fake",
  });
  // The settings above are read when the modules first need them, so the modules load after them.
  const { registerHandlers } = await import("@/handlers");
  const { eventBus } = await import("@/platform/events");
  const { FAKE_PROVIDER, parseModelSetting } = await import("@/modules/ai/model/settings");
  const { modelOf } = await import("@/modules/ai/model/select");
  const { createScriptedModel, loadCases, registerCheckHandler, removeCheckCompanies, runCheck } = await import("@/modules/ai/check");
  const { createDatabase } = await import("@/platform/db");

  const parsed = parseModelSetting(setting);
  if ("problem" in parsed) {
    console.error(`The model ${setting} is not valid: ${parsed.problem}`);
    process.exit(2);
  }
  const fake = parsed.provider === FAKE_PROVIDER;
  const bus = eventBus();
  registerHandlers(bus, { ai: false });
  registerCheckHandler(bus);

  const started = Date.now();
  const total = loadCases().length;
  let spent = 0;
  const reports = await runCheck({
    bus,
    modelFor: () => (fake ? createScriptedModel() : modelOf(setting)!),
    stop: () => spent >= budget,
    onRun: (result) => {
      spent += result.costUsd;
    },
    onCase: (report) => {
      const cost = report.runs.reduce((sum, run) => sum + run.costUsd, 0) / report.runs.length;
      const ms = report.runs.reduce((sum, run) => sum + run.ms, 0) / report.runs.length;
      console.log(`${report.passed ? "PASS" : "FAIL"}  ${report.file}  $${cost.toFixed(4)}  ${(ms / 1000).toFixed(1)} s`);
      for (const problem of new Set(report.runs.flatMap((run) => run.problems))) console.log(`      ${problem}`);
    },
  });
  const runs = reports.flatMap((report) => report.runs);
  const passed = reports.filter((report) => report.passed).length;
  const cost = runs.reduce((sum, run) => sum + run.costUsd, 0);
  const ms = runs.reduce((sum, run) => sum + run.ms, 0);
  console.log("");
  if (reports.length < total) console.log(`The budget of $${budget.toFixed(2)} was spent after ${reports.length} of ${total} conversations; the rest did not run.`);
  console.log(`Model ${setting}: ${passed} of ${reports.length} conversations passed.`);
  // Review of #683: with written answers the attacks test the checks of the server, not whether a model resists them.
  if (fake) console.log("The answers were written in the cases: this tests the checks of the server, not how a model resists the attacks.");
  console.log(`Cost: $${cost.toFixed(4)} in all, $${(cost / Math.max(runs.length, 1)).toFixed(4)} per conversation (${runs.length} runs).`);
  console.log(`Response time: ${(ms / Math.max(runs.length, 1) / 1000).toFixed(1)} s per conversation on average; the check took ${Math.round((Date.now() - started) / 1000)} s.`);
  if (keep) console.log("The companies ai-check-* stay in the database (--keep).");
  else if (!process.env.MIGRATION_DATABASE_URL) console.log("MIGRATION_DATABASE_URL is not set, so the companies ai-check-* stay in the database.");
  else {
    const database = createDatabase(process.env.MIGRATION_DATABASE_URL);
    console.log(`Took out ${await removeCheckCompanies(database)} companies ai-check-*.`);
    await database.$disconnect();
  }
  process.exit(passed === reports.length && reports.length === total ? 0 : 1);
}

void main();
