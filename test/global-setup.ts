import { execFileSync } from "node:child_process";
import type { TestProject } from "vitest/node";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import type { StartedTestContainer } from "testcontainers";
import { IMAGES, startMail } from "./containers";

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
  const { container, ...mail } = await startMail();
  mailContainer = container;
  project.provide("mail", mail);
}

export async function teardown() {
  await postgres?.stop();
  await mailContainer?.stop();
}
