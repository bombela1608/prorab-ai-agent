// `npm run pilot:sample -- <slug> --agreed YYYY-MM-DD [--from YYYY-MM-DD] [--to YYYY-MM-DD]`: 50 random answers of AI
// of one pilot company for the check by hand (PILOT-I5). It reads conversations of real customers, so it runs only
// after the company agreed in writing; --agreed is the date of that agreement. See docs/pilot.md.
import { parseArgs } from "node:util";
import { agreementOf, formatPilotSample, PilotArgumentError, pilotPeriodOf, pilotSample } from "@/modules/reports/pilot";
import { companyOrExit, loadLocalEnvironment } from "./support";

const USAGE = "npm run pilot:sample -- <slug> --agreed YYYY-MM-DD [--from YYYY-MM-DD] [--to YYYY-MM-DD]";

async function main() {
  loadLocalEnvironment();
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { agreed: { type: "string" }, from: { type: "string" }, to: { type: "string" } } });
  const now = new Date();
  try {
    // Checked before the company is looked up, so nothing is read without the agreement.
    agreementOf(values.agreed, now);
    const period = pilotPeriodOf(values, now);
    const company = await companyOrExit(positionals.length === 1 ? positionals[0] : undefined, USAGE);
    const answers = await pilotSample(company, period);
    console.log(answers.length ? formatPilotSample(answers) : "No answers of AI in this period.");
  } catch (error) {
    if (!(error instanceof PilotArgumentError)) throw error;
    console.error(`${error.message} ${USAGE}`);
    process.exit(1);
  }
  process.exit(0);
}

void main();
