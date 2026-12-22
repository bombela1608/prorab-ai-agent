// Makes the demo company of PILOT-B11 for e2e/demo-session.spec.ts with the code of the tests, which Playwright cannot
// load: the company `demo` with `is_demo` and a demo login for the owner and the specialist. Safe to run again.
// TODO: use `npm run demo:build` once PILOT-B11.2 (#582) builds the real demo company.
// Run with `tsx e2e/setup/demo-company.ts`; it uses the database of .env.local.

process.loadEnvFile(".env.local");

async function makeDemoCompany() {
  const { createDatabase } = await import("@/platform/db");
  const { demoCompany } = await import("../../test/demo");
  const owner = createDatabase(process.env.MIGRATION_DATABASE_URL!);
  try {
    await demoCompany(owner);
  } finally {
    await owner.$disconnect();
  }
}

void makeDemoCompany();
