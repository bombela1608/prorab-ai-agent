// `npm run pilot:report -- <slug> [--from YYYY-MM-DD] [--to YYYY-MM-DD]`: the numbers of one pilot company for a
// period (PILOT-I5). It only reads. See docs/pilot.md.
import { parseArgs } from "node:util";
import { formatPilotReport, PilotArgumentError, pilotPeriodOf, pilotReport } from "@/modules/reports/pilot";
import { companyOrExit, loadLocalEnvironment } from "./support";

const USAGE = "npm run pilot:report -- <slug> [--from YYYY-MM-DD] [--to YYYY-MM-DD]";

async function main() {
  loadLocalEnvironment();
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { from: { type: "string" }, to: { type: "string" } } });
  const company = await companyOrExit(positionals.length === 1 ? positionals[0] : undefined, USAGE);
  try {
    console.log(formatPilotReport(await pilotReport(company, pilotPeriodOf(values, new Date()))));
  } catch (error) {
    if (!(error instanceof PilotArgumentError)) throw error;
    console.error(`${error.message} ${USAGE}`);
    process.exit(1);
  }
  process.exit(0);
}

void main();
