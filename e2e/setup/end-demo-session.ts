// Moves the end of one demo session into the past, as if its 4 hours had passed, for e2e/demo.spec.ts. The session is
// named by its token, the value of the cookie, which the database keeps only as its hash (hashToken).
// Run with `tsx e2e/setup/end-demo-session.ts <token>`; it uses the database of .env.local.

process.loadEnvFile(".env.local");

async function endDemoSession() {
  const [token] = process.argv.slice(2);
  const { createDatabase } = await import("@/platform/db");
  const { hashToken } = await import("@/modules/identity/secrets");
  const owner = createDatabase(process.env.MIGRATION_DATABASE_URL!);
  try {
    const { count } = await owner.userSession.updateMany({ where: { tokenHash: hashToken(token), endedAt: null }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    if (count === 0) throw new Error("No open session with this token.");
  } finally {
    await owner.$disconnect();
  }
}

void endDemoSession();
