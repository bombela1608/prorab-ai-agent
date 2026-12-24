import { afterAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { countAttempt, forgetAttempt, ipSubject, UNKNOWN_IP } from "./index";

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

// #567: a customer line gets a whole IPv6 /64, so one address per request must not give a fresh limit each time.
describe("the subject of an address", () => {
  it("is an IPv4 address itself, and one subject for requests without an address", () => {
    expect(ipSubject("198.51.100.7")).toBe("198.51.100.7");
    expect(ipSubject(null)).toBe(UNKNOWN_IP);
  });

  it("is the /64 network of an IPv6 address, however the address is written", () => {
    const subject = "2001:db8:1:2::/64";
    expect(ipSubject("2001:db8:1:2::1")).toBe(subject);
    expect(ipSubject("2001:0DB8:0001:0002:ffff:ffff:ffff:ffff")).toBe(subject);
    expect(ipSubject("2001:db8:1:2:a:b:c:d%eth0")).toBe(subject);
    expect(ipSubject("2001:db8:1:3::1")).not.toBe(subject);
    expect(ipSubject("::1")).toBe("0:0:0:0::/64");
    expect(ipSubject("fe80::1:2:3:4")).toBe("fe80:0:0:0::/64");
  });

  it("is the IPv4 address of an IPv4 address written as IPv6", () => {
    expect(ipSubject("::ffff:198.51.100.7")).toBe("198.51.100.7");
    expect(ipSubject("::ffff:c633:6407")).toBe("198.51.100.7");
  });

  it("is the text itself when it is no address", () => {
    expect(ipSubject("not-an-address")).toBe("not-an-address");
  });
});
