// `npm run ai:check -- --model <provider>:<model>`: runs the 50 conversations of tests/conversations against one model
// and prints the passed cases, the cost per conversation and the response time (PILOT-B3, done when 2; #443). With
// `fake:written` each case plays its own written answers. OpenRouter and Bedrock answer `not_connected` until the owner
// adds their keys, so every case hands over; running them then spends money, so it is the owner's decision.
// The companies of the check are made in the database of .env.local, named ai-check-<id>. The adapters that reach
// people are the fakes in memory, so no email, file or event leaves the process.
import { loadLocalEnvironment } from "./local-environment";

/** The daily cost limit of a check company, in US dollars: high enough that one check never reaches it. */
const CHECK_COST_LIMIT_USD = 20;

function modelArgument(): string {
  const index = process.argv.indexOf("--model");
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  if (!value) {
    console.error("Usage: npm run ai:check -- --model <provider>:<model>, such as fake:written or openrouter:deepseek/deepseek-v4.1-flash-1214.");
    process.exit(2);
  }
  return value;
}

async function main() {
  const setting = modelArgument();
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
  const { createScriptedModel, registerCheckHandler, runCheck } = await import("@/modules/ai/check");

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
  const reports = await runCheck({
    bus,
    modelFor: () => (fake ? createScriptedModel() : modelOf(setting)!),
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
  console.log(`Model ${setting}: ${passed} of ${reports.length} conversations passed.`);
  console.log(`Cost: $${cost.toFixed(4)} in all, $${(cost / runs.length).toFixed(4)} per conversation (${runs.length} runs).`);
  console.log(`Response time: ${(ms / runs.length / 1000).toFixed(1)} s per conversation on average; the check took ${Math.round((Date.now() - started) / 1000)} s.`);
  process.exit(passed === reports.length ? 0 : 1);
}

void main();
