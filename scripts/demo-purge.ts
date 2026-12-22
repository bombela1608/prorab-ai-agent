// `npm run demo:purge`: deletes every old copy of the demo company, demo-old-<yyyymmdd>, with the purge login
// (PILOT-B11). It deletes nothing of the copy at `demo`. A second run finishes a run that stopped. See "The demo company"
// in docs/operations.md.
import { checkPurgeLogin, PurgeLoginError } from "@/modules/company/purge";
import { purgeOldDemoCopies } from "@/modules/demo";
import { loadLocalEnvironment } from "./local-environment";

async function main() {
  loadLocalEnvironment();
  await checkPurgeLogin().catch((error: unknown) => {
    if (!(error instanceof PurgeLoginError)) throw error;
    console.error(`${error.message} Nothing is deleted.`);
    process.exit(1);
  });
  const report = await purgeOldDemoCopies();
  console.log(report.copies.length === 0 ? "No old copy of the demo company." : `Deleted ${report.copies.join(", ")}: ${report.rows} rows and ${report.files} files.`);
  process.exit(0);
}

void main();
