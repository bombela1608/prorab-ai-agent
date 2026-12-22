// `npm run demo:build`: builds a copy of the demo company "Bright Home Services" and gives it the address `demo`
// (PILOT-B11). `npm run db:reset` runs it for local work. The copy uses the fakes of the adapters that reach people.
import "@/platform/graphql/endpoints";
import { registerHandlers } from "@/handlers";
import { buildDemoCompany, DEMO_SLUG } from "@/modules/demo";
import { eventBus } from "@/platform/events";
import { findCompany } from "@/platform/tenancy";
import { loadLocalEnvironment } from "./local-environment";

async function main() {
  loadLocalEnvironment();
  // TODO: build under demo-<yyyymmdd> and switch the address in one transaction (B11.4, #584), so a release can run it.
  if (await findCompany(DEMO_SLUG)) {
    console.error(`A company with the address ${DEMO_SLUG} exists. Building a second copy and switching to it comes with #584.`);
    process.exit(1);
  }
  const started = Date.now();
  registerHandlers(eventBus());
  const copy = await buildDemoCompany({ slug: DEMO_SLUG, bus: eventBus() });
  console.log(`Demo company built at ${copy.slug} in ${Math.round((Date.now() - started) / 1000)} seconds.`);
  process.exit(0);
}

void main();
