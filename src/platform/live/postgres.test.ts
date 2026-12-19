import { Client } from "pg";
import { afterAll, describe, expect, inject, it, vi } from "vitest";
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

  it("keeps trying when listening again fails, as while the database restarts", async () => {
    const name = `prorab-live-test-${newId()}`;
    const own = createPostgresLiveUpdates(inject("databaseUrl"), { applicationName: name });
    const tenantId = newId();
    const got: unknown[] = [];
    await own.listen(tenantId, "restart", (message) => void got.push(message));
    // The first try to listen again finds the database still starting; the pool for sending is not touched.
    const connect = Client.prototype.connect;
    let tries = 0;
    const refused = vi.spyOn(Client.prototype, "connect").mockImplementation(function (this: Client & { connectionParameters: { application_name?: string } }, ...args: unknown[]) {
      if (this.connectionParameters.application_name === name && tries++ === 0) return Promise.reject(new Error("the database system is starting up"));
      return (connect as (...args: unknown[]) => unknown).apply(this, args);
    } as never);
    try {
      await owner.$queryRaw`select pg_terminate_backend(pid) from pg_stat_activity where application_name = ${name}`;
      await expect
        .poll(
          async () => {
            await own.notify(tenantId, "restart", { type: "test", id: "after" });
            return got;
          },
          { timeout: 15_000, interval: 500 },
        )
        .toContainEqual({ type: "test", id: "after" });
      expect(tries).toBeGreaterThan(1);
    } finally {
      refused.mockRestore();
      await own.close();
    }
  });

  it("gives a message to every listener, also when one of them throws", async () => {
    const own = createPostgresLiveUpdates(inject("databaseUrl"));
    const tenantId = newId();
    const got: unknown[] = [];
    await own.listen(tenantId, "many", () => {
      throw new Error("a broken page");
    });
    await own.listen(tenantId, "many", (message) => void got.push(message));
    await expect
      .poll(
        async () => {
          await own.notify(tenantId, "many", { type: "test", id: "both" });
          return got;
        },
        { timeout: 5_000, interval: 200 },
      )
      .toContainEqual({ type: "test", id: "both" });
    await own.close();
  });
});
