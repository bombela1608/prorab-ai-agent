import { afterAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { countAttempt, forgetAttempt } from "./index";

const owner = createDatabase(inject("ownerDatabaseUrl"));

afterAll(async () => {
  await owner.$disconnect();
});

const MINUTE_MS = 60_000;

// #142: counting wrote updated_at from the clock of the database, taking back from the clock of the command.
describe("attempts", () => {
  it("are written with the time of the command, counted and taken back", async () => {
    const key = `test:${newId()}`;
    const counted = new Date("2026-01-01T10:00:10Z");
    const again = new Date("2026-01-01T10:00:20Z");
    const back = new Date("2026-01-01T10:00:30Z");
    expect(await owner.$transaction((tx) => countAttempt(tx, key, MINUTE_MS, counted))).toBe(1);
    expect(await owner.rateLimit.findFirstOrThrow({ where: { key } })).toMatchObject({ attempts: 1, createdAt: counted, updatedAt: counted });
    expect(await owner.$transaction((tx) => countAttempt(tx, key, MINUTE_MS, again))).toBe(2);
    expect(await owner.rateLimit.findFirstOrThrow({ where: { key } })).toMatchObject({ attempts: 2, updatedAt: again });
    await owner.$transaction((tx) => forgetAttempt(tx, key, MINUTE_MS, back));
    expect(await owner.rateLimit.findFirstOrThrow({ where: { key } })).toMatchObject({ attempts: 1, updatedAt: back });
  });
});
