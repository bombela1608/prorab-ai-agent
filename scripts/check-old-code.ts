// PILOT-I4: every migration after CHECKED_AFTER works with the code of the version before it (scripts/migration-safety.ts).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CHECKED_AFTER, oldCodeProblems } from "./migration-safety";

const MIGRATIONS = "prisma/migrations";

let failed = false;
const checked = readdirSync(MIGRATIONS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name > CHECKED_AFTER)
  .map((entry) => entry.name)
  .sort();
for (const migration of checked) {
  for (const problem of oldCodeProblems(readFileSync(join(MIGRATIONS, migration, "migration.sql"), "utf8"))) {
    failed = true;
    console.error(`${migration}: ${problem.reason}.\n  ${problem.statement}`);
  }
}
if (failed) {
  console.error("The old version runs on the new database during a release and after going back. Add first, take away in a later release; see scripts/migration-safety.ts.");
  process.exit(1);
}
console.log(`Migrations: ${checked.length} after the last released one work with the old code.`);
