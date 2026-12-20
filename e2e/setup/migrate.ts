// Global setup of playwright.config.ts, before the warm-up: applies the migrations of this checkout to the database of
// .env.local, which the real server, its worker and the setup scripts of the integration specs use. `npm run dev` does
// the same when it starts, but a server started before a pull, or a database that only CI migrated, would otherwise
// make the integration specs fail on a missing column. CI also migrates in its e2e job; a second run changes nothing.
import { execFileSync } from "node:child_process";

export default function migrate() {
  // prisma.config.ts reads .env.local and connects as the owner of the schema (MIGRATION_DATABASE_URL).
  execFileSync("npx", ["prisma", "migrate", "deploy"], { stdio: "inherit" });
}
