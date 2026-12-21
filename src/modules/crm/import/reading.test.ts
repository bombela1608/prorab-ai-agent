import { describe, expect, it } from "vitest";
import { readerEnv, readImport } from "./reading";

// PILOT-B9, Decided: the file is read in a process without database credentials or other secrets (#429).

const SECRETS = { DATABASE_URL: "postgres://app:secret@db/prorab", DATABASE_OWNER_URL: "postgres://owner:secret@db/prorab", AWS_SECRET_ACCESS_KEY: "secret", SESSION_SECRET: "secret", STRIPE_SECRET_KEY: "sk_test" };

describe("the process that reads an import file", () => {
  it("gets only what Node.js needs, no database address and no key", () => {
    expect(readerEnv({ ...SECRETS, PATH: "/usr/bin", HOME: "/home/app", NODE_ENV: "production" })).toEqual({ PATH: "/usr/bin", HOME: "/home/app", NODE_ENV: "production" });
  });

  it("reads and checks the rows while the worker holds the secrets", async () => {
    const before = Object.fromEntries(Object.keys(SECRETS).map((name) => [name, process.env[name]]));
    Object.assign(process.env, SECRETS);
    try {
      const read = await readImport(new TextEncoder().encode("Name;Phone\nAnn Example;(312) 555-0100\n"), { name: "Name", phone: "Phone" }, "US");
      expect(read).toMatchObject({ header: ["Name", "Phone"], phoneColumn: 1, rows: [{ line: 2, cells: ["Ann Example", "(312) 555-0100"] }] });
    } finally {
      for (const [name, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  }, 60_000);
});
