import { defineConfig } from "prisma/config";

// The Prisma CLI reads DATABASE_URL from the environment or from .env.local, as the application does.
try {
  process.loadEnvFile(".env.local");
} catch {
  // Without the file the environment alone is used, as in CI and online.
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: process.env.DATABASE_URL ?? "" },
});
