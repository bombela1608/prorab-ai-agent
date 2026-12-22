// `npm run demo:build`: builds a new copy of the demo company "Bright Home Services" under demo-<yyyymmdd> and gives it
// the address `demo` when it is complete; the old copy gets demo-old-<yyyymmdd> (PILOT-B11). `npm run db:reset` and the
// release task run it. If the build fails, the old copy stays and the command ends with code 1. The copy uses the
// fakes of the adapters that reach people. If another build runs, it changes nothing and ends with code 0.
import "@/platform/graphql/endpoints";
import { registerHandlers } from "@/handlers";
import { renewDemoCompany } from "@/modules/demo";
import { config } from "@/platform/config";
import { eventBus } from "@/platform/events";
import { takeDemoBuildLock } from "./demo-lock";
import { loadLocalEnvironment } from "./local-environment";

async function main() {
  loadLocalEnvironment();
  // Not an error: the build that holds the lock makes the copy. process.exit below gives the lock back.
  if (!(await takeDemoBuildLock(config().DATABASE_URL))) {
    console.log("Another build of the demo company runs, so this one changes nothing.");
    process.exit(0);
  }
  const started = Date.now();
  registerHandlers(eventBus());
  const result = await renewDemoCompany({ bus: eventBus() });
  const seconds = Math.round((Date.now() - started) / 1000);
  if (!result.ok) {
    console.error(`The demo company was not built (${seconds} seconds); the old copy stays at demo.`, result.error);
    process.exit(1);
  }
  console.log(`Demo company built at demo in ${seconds} seconds.${result.old ? ` The old copy is ${result.old}; npm run demo:purge deletes it.` : ""}`);
  process.exit(0);
}

void main();
