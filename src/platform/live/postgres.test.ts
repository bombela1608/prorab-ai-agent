import { afterAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { liveUpdatesContract } from "./contract";
import { createPostgresLiveUpdates } from "./postgres";

const live = createPostgresLiveUpdates(inject("databaseUrl"));

afterAll(async () => {
  await live.close();
});

liveUpdatesContract("postgres", () => live);

describe("the postgres adapter after a lost connection", () => {
  const owner = createDatabase(inject("ownerDatabaseUrl"));
  afterAll(async () => {
    await owner.$disconnect();
  });

  it("does not stop the process, listens again and gives the next message", async () => {
    const name = `prorab-live-test-${newId()}`;
    const own = createPostgresLiveUpdates(inject("databaseUrl"), { applicationName: name });
    const tenantId = newId();
    const got: unknown[] = [];
    await own.listen(tenantId, "lost", (message) => void got.push(message));
    // The database ends the listening connection, as a failover or an idle timeout does.
    const ended = await owner.$queryRaw<{ ended: boolean }[]>`select pg_terminate_backend(pid) as ended from pg_stat_activity where application_name = ${name}`;
    expect(ended).toEqual([{ ended: true }]);
    await expect
      .poll(
        async () => {
          await own.notify(tenantId, "lost", { type: "test", id: "after" });
          return got;
        },
        { timeout: 15_000, interval: 500 },
      )
      .toContainEqual({ type: "test", id: "after" });
    await own.close();
  });
});
