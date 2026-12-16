import { defineConfig } from "prisma/config";

// The Prisma CLI connects as the owner of the schema: MIGRATION_DATABASE_URL, or DATABASE_URL where both are the same.
try {
  process.loadEnvFile(".env.local");
} catch {
  // Without the file the environment alone is used, as in CI and online.
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations", seed: "tsx prisma/seed.ts" },
  datasource: { url: process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL ?? "" },
});
