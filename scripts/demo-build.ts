// `npm run demo:build`: builds a new copy of the demo company "Bright Home Services" under demo-<yyyymmdd> and gives it
// the address `demo` when it is complete; the old copy gets demo-old-<yyyymmdd> (PILOT-B11). `npm run db:reset` and the
// release task run it. It waits while another build runs, such as the nightly one (DEMO_BUILD_LOCK). If the build
// fails, the old copy stays and the command ends with code 1. The copy uses the fakes of the adapters that reach people.
import "@/platform/graphql/endpoints";
import { registerHandlers } from "@/handlers";
import { renewDemoCompany } from "@/modules/demo";
import { eventBus } from "@/platform/events";
import { loadLocalEnvironment } from "./local-environment";

async function main() {
  loadLocalEnvironment();
  const started = Date.now();
  registerHandlers(eventBus());
  const result = await renewDemoCompany({ bus: eventBus() });
  const seconds = Math.round((Date.now() - started) / 1000);
  if (!result.ok && "skipped" in result) {
    // Not with the default wait of renewDemoCompany; kept so a skip is never taken for a build.
    console.error(`The demo company was not built (${seconds} seconds): another build held the lock.`);
    process.exit(1);
  }
  if (!result.ok) {
    console.error(`The demo company was not built (${seconds} seconds); the old copy stays at demo.`, result.error);
    process.exit(1);
  }
  console.log(`Demo company built at demo in ${seconds} seconds.${result.old ? ` The old copy is ${result.old}; npm run demo:purge deletes it.` : ""}`);
  process.exit(0);
}

void main();
