// Forgets the demo starts counted per address (DEMO_SESSIONS_PER_IP_HOUR in src/modules/identity/demo.ts) for
// e2e/demo.spec.ts. Locally every test comes from the same address, so a run, its retry and the runs before it in the
// same hour would otherwise reach the limit. Run with `tsx e2e/setup/forget-demo-starts.ts`; it uses .env.local.

process.loadEnvFile(".env.local");

/** The start of the key of the limit, as in src/modules/identity/demo.ts. */
const DEMO_START_KEY = "demo-session:";

async function forgetDemoStarts() {
  const { createDatabase } = await import("@/platform/db");
  const owner = createDatabase(process.env.MIGRATION_DATABASE_URL!);
  try {
    await owner.rateLimit.deleteMany({ where: { key: { startsWith: DEMO_START_KEY } } });
  } finally {
    await owner.$disconnect();
  }
}

void forgetDemoStarts();
