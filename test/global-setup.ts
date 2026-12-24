import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestProject } from "vitest/node";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import type { StartedTestContainer } from "testcontainers";
import { IMAGES, startMail } from "./containers";
import { createdRowsMessage, wrongCreatedRows } from "./created-history";

declare module "vitest" {
  export interface ProvidedContext {
    /** Login of the application: no rights outside withTenant and asSystem. */
    databaseUrl: string;
    /** Owner of the schema, for tests that look past row-level security. */
    ownerDatabaseUrl: string;
    /** Login of the purge job: only `app_purge`, without inheriting its rights. */
    purgeDatabaseUrl: string;
    /**
     * The one Mailpit of the run. The sending of account messages takes every waiting message of the shared database,
     * so every test file must send to the same mailbox, or one file would deliver the mail of another elsewhere.
     */
    mail: { host: string; smtpPort: number; api: string };
  }
}

let postgres: StartedPostgreSqlContainer | undefined;
let companyLogDir: string | undefined;
let mailContainer: StartedTestContainer | undefined;

const APP_LOGIN = "prorab_app";
const APP_LOGIN_SQL = `CREATE ROLE ${APP_LOGIN} LOGIN PASSWORD '${APP_LOGIN}' NOINHERIT IN ROLE app_runtime, app_system, app_demo`;
const PURGE_LOGIN = "prorab_purge";
const PURGE_LOGIN_SQL = `CREATE ROLE ${PURGE_LOGIN} LOGIN PASSWORD '${PURGE_LOGIN}' NOINHERIT IN ROLE app_purge`;

/** Starts one PostgreSQL for the whole test run and applies all migrations to it. */
export async function setup(project: TestProject) {
  postgres = await new PostgreSqlContainer(IMAGES.postgres).start();
  const ownerDatabaseUrl = postgres.getConnectionUri();
  execFileSync("npx", ["prisma", "migrate", "deploy"], {
    env: { ...process.env, MIGRATION_DATABASE_URL: ownerDatabaseUrl, DATABASE_URL: ownerDatabaseUrl },
    stdio: "pipe",
  });
  // The same login as docker/postgres/init.sql makes locally.
  for (const sql of [APP_LOGIN_SQL, PURGE_LOGIN_SQL]) {
    await postgres.exec(["psql", "-U", postgres.getUsername(), "-d", postgres.getDatabase(), "-c", sql]);
  }
  const loginUrl = (login: string) => {
    const url = new URL(ownerDatabaseUrl);
    url.username = login;
    url.password = login;
    return url.toString();
  };
  project.provide("databaseUrl", loginUrl(APP_LOGIN));
  project.provide("purgeDatabaseUrl", loginUrl(PURGE_LOGIN));
  project.provide("ownerDatabaseUrl", ownerDatabaseUrl);
  companyLogDir = mkdtempSync(join(tmpdir(), "prorab-companies-"));
  project.provide("companyLog", join(companyLogDir, "companies.jsonl"));
  const { container, ...mail } = await startMail();
  mailContainer = container;
  project.provide("mail", mail);
}

/**
 * After all files: every record with a status has exactly one `created` row (#622). A thrown error makes `vitest run`
 * exit with 1 and print the list. The containers stop either way.
 */
export async function teardown() {
  try {
    if (postgres) {
      const started = performance.now();
      const wrong = await wrongCreatedRows(postgres.getConnectionUri());
      console.log(`History check: ${Math.round(performance.now() - started)} ms.`);
      if (wrong.length > 0) throw new Error(createdRowsMessage(wrong, join(companyLogDir!, "companies.jsonl")));
    }
  } finally {
    await postgres?.stop();
    await mailContainer?.stop();
    if (companyLogDir) rmSync(companyLogDir, { recursive: true, force: true });
  }
}
