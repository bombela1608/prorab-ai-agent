// Fails when the demo copy is missing or stale, for e2e/demo.ts when E2E_DEMO_BUILT says that a step built it before
// the tests. Run with `tsx e2e/setup/check-demo-copy.ts <ISO time the build started>`; it uses .env.local.

process.loadEnvFile(".env.local");

async function checkDemoCopy() {
  const { demoBuiltSince, demoCopyProblem } = await import("../demo-copy");
  const { DEMO_ROLES, DEMO_SLUG } = await import("@/app/demo/paths");
  const { createDatabase } = await import("@/platform/db");
  const since = demoBuiltSince(process.argv[2] ?? "");
  const owner = createDatabase(process.env.MIGRATION_DATABASE_URL!);
  try {
    const row = await owner.tenant.findUnique({ where: { slug: DEMO_SLUG }, select: { id: true, isDemo: true, updatedAt: true } });
    const logins = row
      ? await owner.membership.findMany({
          where: { tenantId: row.id, status: "active", user: { isDemo: true }, role: { key: { in: [...DEMO_ROLES] } } },
          select: { role: { select: { key: true } } },
        })
      : [];
    const problem = demoCopyProblem(row, logins.map((login) => login.role.key), DEMO_ROLES, since);
    if (problem) {
      console.error(`The demo copy is not ready: ${problem}. E2E_DEMO_BUILT says the step demo:build made it; run npm run demo:build, or unset E2E_DEMO_BUILT so the tests build one.`);
      process.exitCode = 1;
    }
  } finally {
    await owner.$disconnect();
  }
}

void checkDemoCopy();
