// `npm run company:close -- <slug> --reason <text> [--cancel]`: our support starts the deletion of a company on its
// request, or cancels it within the 30 days (MVP-I5). See "Deleting a company" in docs/operations.md.
import { parseArgs } from "node:util";
import { purgeFromOf } from "@/modules/company/purge";
import { cancelCompanyClosure, closeCompany } from "@/modules/company/support";
import { companyOrExit, exitWithErrors, loadLocalEnvironment, runAsSupport } from "./support";

const USAGE = "npm run company:close -- <slug> --reason <text> [--cancel]";

async function main() {
  loadLocalEnvironment();
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { reason: { type: "string" }, cancel: { type: "boolean" } } });
  const company = await companyOrExit(positionals.length === 1 ? positionals[0] : undefined, USAGE);
  const result = await runAsSupport(values.cancel ? cancelCompanyClosure : closeCompany, company, { reason: values.reason ?? "" });
  if (!result.ok) exitWithErrors(result);
  if (values.cancel) {
    console.log(`${company.slug} is active again. Nothing was deleted.`);
  } else {
    const purgeFrom = purgeFromOf(new Date(result.value.closingAt!));
    console.log(`${company.slug} is closing. Run company:purge from ${purgeFrom.toISOString()} on. Until then --cancel undoes it.`);
  }
  process.exit(0);
}

void main();
