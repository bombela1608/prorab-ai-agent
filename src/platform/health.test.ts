import { afterAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { databaseReachable } from "./health";

const reachable = createDatabase(inject("databaseUrl"));
// Port 1 never has a database, so the connection fails at once.
const unreachable = createDatabase("postgresql://nobody:nothing@127.0.0.1:1/none");

afterAll(async () => {
  await reachable.$disconnect();
  await unreachable.$disconnect();
});

describe("databaseReachable", () => {
  it("is true when the database answers", async () => {
    expect(await databaseReachable(reachable)).toBe(true);
  });

  it("is false when the database cannot be reached", async () => {
    expect(await databaseReachable(unreachable)).toBe(false);
  });
});
