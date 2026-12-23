// Waits until the worker has run every event that it may run now, for e2e/demo-nightly.spec.ts: a switch to a new copy
// of the demo leaves its events to the worker, and a test after it in the same run waits behind them. Prints how many
// waited and how long the worker took, on its last line. Run with `tsx e2e/setup/wait-for-events.ts <timeout ms>`; it
// uses the database of .env.local.

process.loadEnvFile(".env.local");

async function waitForEvents() {
  const timeoutMs = Number(process.argv[2] ?? 180_000);
  const { DEMO_SLUG } = await import("@/app/demo/paths");
  const { createDatabase } = await import("@/platform/db");
  const owner = createDatabase(process.env.MIGRATION_DATABASE_URL!);
  // The events the worker may claim now, as `claim` in src/platform/events/postgres.ts chooses them, and the events it
  // runs now (claimed, their hold not over): a running handler keeps a place of its group from the next events.
  const waiting = async () => {
    const [row] = await owner.$queryRaw<{ waiting: number }[]>`
      select count(*)::int as waiting from outbox_event
      where published_at is null and failed_at is null
        and (next_attempt_at is null or next_attempt_at <= now() or claimed_at is not null)
        and tenant_id not in (select id from tenant where is_demo and slug <> ${DEMO_SLUG})`;
    return row.waiting;
  };
  const byType = () =>
    owner.$queryRaw<{ type: string; running: number; due: number; later: number }[]>`
      select event_type as type, count(*) filter (where claimed_at is not null)::int as running,
        count(*) filter (where claimed_at is null and (next_attempt_at is null or next_attempt_at <= now()))::int as due,
        count(*) filter (where claimed_at is null and next_attempt_at > now())::int as later
      from outbox_event where published_at is null and failed_at is null
      group by event_type order by count(*) desc limit 8`;
  const started = Date.now();
  try {
    const first = await waiting();
    let left = first;
    while (left > 0 && Date.now() - started < timeoutMs) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      left = await waiting();
    }
    console.log(JSON.stringify({ waitingAtStart: first, waitingAtEnd: left, waitedMs: Date.now() - started, unpublished: await byType() }));
    if (left > 0) process.exitCode = 1;
  } finally {
    await owner.$disconnect();
  }
}

void waitForEvents();
