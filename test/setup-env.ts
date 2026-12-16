import { readFileSync } from "node:fs";
import { inject } from "vitest";

// Settings for code that reads config(): the values of .env.example, with the database of this test run.
for (const line of readFileSync(".env.example", "utf8").split("\n")) {
  const match = /^([A-Z_]+)=(.*)$/.exec(line);
  if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2];
}
process.env.DATABASE_URL = inject("databaseUrl");
process.env.MIGRATION_DATABASE_URL = inject("ownerDatabaseUrl");
