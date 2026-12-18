// `npm run company:change -- <slug> --reason <text> [--name <name>] [--country <code>] [--currency <code>]`: our support
// changes the name, country or currency of a company on its request (MVP-B2). See "Changing a company" in docs/operations.md.
import { parseArgs } from "node:util";
import { changeCompanyDetails } from "@/modules/company/support";
import { companyOrExit, exitWithErrors, loadLocalEnvironment, runAsSupport } from "./support";

const USAGE = "npm run company:change -- <slug> --reason <text> [--name <name>] [--country <code>] [--currency <code>]";

async function main() {
  loadLocalEnvironment();
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { name: { type: "string" }, country: { type: "string" }, currency: { type: "string" }, reason: { type: "string" } },
  });
  const company = await companyOrExit(positionals.length === 1 ? positionals[0] : undefined, USAGE);
  const input = { legalName: values.name, country: values.country, currency: values.currency, reason: values.reason ?? "" };
  const result = await runAsSupport(changeCompanyDetails, company, input);
  if (!result.ok) exitWithErrors(result);
  const { before, after, changed } = result.value;
  if (changed.length === 0) {
    console.log(`Nothing changed: ${company.slug} already has these values.`);
  } else {
    for (const key of changed) console.log(`${key}: ${before[key]} -> ${after[key]}`);
    console.log(`${company.slug} is changed. The audit log has the entry tenant.details_changed.`);
  }
  process.exit(0);
}

void main();
