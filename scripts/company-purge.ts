// `npm run company:purge -- <slug> --reason <text>`: our support deletes a company 30 days after company:close (MVP-I5).
// It deletes the rows, files, invitation links and sessions of the company, then marks it deleted. A second run finishes a run
// that stopped. See "Deleting a company" in docs/operations.md.
import { parseArgs } from "node:util";
import { checkPurgeLogin, LegalHoldError, purgeCompany, PurgeLoginError } from "@/modules/company/purge";
import { completeCompanyPurge, startCompanyPurge } from "@/modules/company/support";
import { companyOrExit, exitWithErrors, loadLocalEnvironment, runAsSupport } from "./support";

const USAGE = "npm run company:purge -- <slug> --reason <text>";

async function main() {
  loadLocalEnvironment();
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { reason: { type: "string" } } });
  const company = await companyOrExit(positionals.length === 1 ? positionals[0] : undefined, USAGE);
  const input = { reason: values.reason ?? "" };
  if (company.status === "deleted") {
    console.log(`${company.slug} is already deleted.`);
    process.exit(0);
  }
  // Both checks come before any change: entering `purging` cannot be undone, and a run that stopped deletes at once.
  if (!input.reason.trim()) {
    console.error(`Give the reason of the change: ${USAGE}`);
    process.exit(1);
  }
  await checkPurgeLogin().catch((error: unknown) => {
    if (!(error instanceof PurgeLoginError)) throw error;
    console.error(`${error.message} Nothing is changed.`);
    process.exit(1);
  });
  // A company already in `purging` is the rest of a run that stopped.
  if (company.status !== "purging") {
    const started = await runAsSupport(startCompanyPurge, company, input);
    if (!started.ok) exitWithErrors(started);
  }
  const report = await purgeCompany(company.id).catch((error: unknown) => {
    if (!(error instanceof LegalHoldError)) throw error;
    console.error(`${company.slug} is under a legal hold. Nothing is deleted. Run the purge again after the hold ends.`);
    process.exit(1);
  });
  const rows = Object.values(report.rows).reduce((sum, count) => sum + count, 0);
  console.log(`Deleted: ${rows} rows in ${Object.keys(report.rows).length} tables, ${report.files} files, ${report.links} invitation links, ${report.sessions} sessions.`);
  const completed = await runAsSupport(completeCompanyPurge, company, input);
  if (!completed.ok) exitWithErrors(completed);
  console.log(`${company.slug} is deleted. Its address stays taken.`);
  process.exit(0);
}

void main();
