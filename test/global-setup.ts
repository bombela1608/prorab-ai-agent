import { execFileSync } from "node:child_process";
import type { TestProject } from "vitest/node";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { IMAGES } from "./containers";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

let postgres: StartedPostgreSqlContainer | undefined;

/** Starts one PostgreSQL for the whole test run and applies all migrations to it. */
export async function setup(project: TestProject) {
  postgres = await new PostgreSqlContainer(IMAGES.postgres).start();
  const databaseUrl = postgres.getConnectionUri();
  execFileSync("npx", ["prisma", "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: "pipe",
  });
  project.provide("databaseUrl", databaseUrl);
}

export async function teardown() {
  await postgres?.stop();
}
