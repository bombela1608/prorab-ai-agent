// Applies all migrations to an empty PostgreSQL and fails if the result differs from prisma/schema.prisma.
import { execFileSync } from "node:child_process";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { IMAGES } from "../test/containers";

async function main() {
  const postgres = await new PostgreSqlContainer(IMAGES.postgres).start();
  // Both settings point to the container, so .env.local can never send the check to another database.
  const env = { ...process.env, DATABASE_URL: postgres.getConnectionUri(), MIGRATION_DATABASE_URL: postgres.getConnectionUri() };
  try {
    execFileSync("npx", ["prisma", "migrate", "deploy"], { env, stdio: "pipe" });
    // Exit code 2 means a difference. Rules added by hand, such as policies, are not part of the Prisma schema and are not compared.
    execFileSync(
      "npx",
      ["prisma", "migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code"],
      { env, stdio: "inherit" },
    );
    console.log("Migrations: they apply to an empty database and match prisma/schema.prisma.");
  } catch {
    console.error("Migrations: they fail or differ from prisma/schema.prisma. Create a migration with `npx prisma migrate dev`.");
    process.exitCode = 1;
  } finally {
    await postgres.stop();
  }
}

void main();
