// Moves the last use of the sessions of a login back in time, as if the browser had been closed that long, for
// e2e/session.spec.ts: a saved session must still open the pages after a release and a pause shorter than the idle
// limit. Run with `tsx e2e/setup/age-session.ts <email> <minutes>`; it uses the database of .env.local.

process.loadEnvFile(".env.local");

async function ageSessions() {
  const [email, minutes] = process.argv.slice(2);
  const { createDatabase } = await import("@/platform/db");
  const owner = createDatabase(process.env.MIGRATION_DATABASE_URL!);
  try {
    const user = await owner.appUser.findFirstOrThrow({ where: { email }, select: { id: true } });
    const lastSeenAt = new Date(Date.now() - Number(minutes) * 60_000);
    const { count } = await owner.userSession.updateMany({ where: { subjectId: user.id, endedAt: null }, data: { lastSeenAt } });
    if (count === 0) throw new Error(`No open session of ${email}.`);
  } finally {
    await owner.$disconnect();
  }
}

void ageSessions();
