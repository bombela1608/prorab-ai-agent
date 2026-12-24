import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { createCompany } from "./companies";

// #535: the migration that closed stale handoffs changed no row online. There the migrations run as the owner of the
// schema, which is no superuser and has no BYPASSRLS, and company tables force row level security. Locally the owner is
// a superuser and sees every row, so this test makes such an owner, as online, inside a transaction that it rolls back.

const OLD_MIGRATION = "prisma/migrations/20261220010000_handoff_closed/migration.sql";
const NEW_MIGRATION = "prisma/migrations/20261223150000_handoff_closed_rls/migration.sql";
/** A schema owner as on RDS: no superuser, no BYPASSRLS. Made and dropped inside the transaction of the test. */
const ONLINE_OWNER = "test_online_owner";

const client = new Client({ connectionString: inject("ownerDatabaseUrl") });
const database = createDatabase(inject("databaseUrl"));

/** The data step of the old migration: its last statement, the UPDATE. */
const oldUpdate = () => {
  const sql = readFileSync(OLD_MIGRATION, "utf8");
  return sql.slice(sql.indexOf("UPDATE handoff"));
};

beforeAll(() => client.connect());
afterAll(async () => {
  await client.end();
  await database.$disconnect();
});

it("closes the open handoffs of conversations that no longer wait, under forced row level security", async () => {
  const { id: tenantId } = await createCompany(database);
  const resolvedAt = new Date("2026-12-19T10:00:00Z");
  await client.query("begin");
  try {
    const conversation = async (status: string) => {
      const id = newId();
      await client.query(
        "insert into conversation (id, tenant_id, audience, status, last_message_at, updated_at) values ($1, $2, 'customer', $3, $4, $4)",
        [id, tenantId, status, resolvedAt],
      );
      return id;
    };
    const handoff = async (conversationId: string, acceptedAt: Date | null = null) => {
      const id = newId();
      await client.query(
        "insert into handoff (id, tenant_id, conversation_id, reason, summary, requested_at, accepted_at) values ($1, $2, $3, 'requested', '', $4, $5)",
        [id, tenantId, conversationId, new Date("2026-12-19T09:00:00Z"), acceptedAt],
      );
      return id;
    };
    // Left open by a conversation that was resolved before the old migration ran: the bug.
    const stale = await handoff(await conversation("resolved"));
    // Still waiting for a person: stays open.
    const waiting = await handoff(await conversation("human_queued"));
    // Accepted by a person: stays as it is.
    const acceptedAt = new Date("2026-12-19T09:30:00Z");
    const accepted = await handoff(await conversation("human_active"), acceptedAt);

    await client.query(`create role ${ONLINE_OWNER} nosuperuser nobypassrls`);
    await client.query(`alter table handoff owner to ${ONLINE_OWNER}`);
    await client.query(`alter table conversation owner to ${ONLINE_OWNER}`);
    await client.query(`set local role ${ONLINE_OWNER}`);

    // The old step sees no row, as online.
    expect((await client.query(oldUpdate())).rowCount).toBe(0);

    await client.query(readFileSync(NEW_MIGRATION, "utf8"));

    await client.query("reset role");
    const closedAt = async (id: string) => (await client.query<{ closed_at: Date | null; accepted_at: Date | null }>("select closed_at, accepted_at from handoff where id = $1", [id])).rows[0];
    expect(await closedAt(stale)).toEqual({ closed_at: resolvedAt, accepted_at: null });
    expect(await closedAt(waiting)).toEqual({ closed_at: null, accepted_at: null });
    expect(await closedAt(accepted)).toEqual({ closed_at: null, accepted_at: acceptedAt });
    const forced = await client.query<{ relname: string; relforcerowsecurity: boolean }>(
      "select relname, relforcerowsecurity from pg_class where relname in ('handoff', 'conversation') and relnamespace = 'public'::regnamespace order by relname",
    );
    expect(forced.rows).toEqual([
      { relname: "conversation", relforcerowsecurity: true },
      { relname: "handoff", relforcerowsecurity: true },
    ]);
  } finally {
    await client.query("rollback");
  }
});
