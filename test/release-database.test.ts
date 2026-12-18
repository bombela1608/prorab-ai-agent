import { execFileSync } from "node:child_process";
import pg from "pg";
import { describe, expect, inject, it } from "vitest";

// MVP-I5: the database part of a release (scripts/release-database.ts), as the release task runs it online.
// A login of its own, so the login of the other tests stays as it is.
const LOGIN = "release_check_login";

function release(password: string) {
  execFileSync("npx", ["tsx", "scripts/release-database.ts"], {
    env: { ...process.env, MIGRATION_DATABASE_URL: inject("ownerDatabaseUrl"), DATABASE_APP_USER: LOGIN, DATABASE_APP_PASSWORD: password },
    stdio: "pipe",
  });
}

async function connectsWith(password: string): Promise<boolean> {
  const url = new URL(inject("ownerDatabaseUrl"));
  url.username = LOGIN;
  url.password = password;
  const client = new pg.Client({ connectionString: url.toString() });
  try {
    await client.connect();
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => undefined);
  }
}

describe("the database part of a release", () => {
  it("makes the login of the application with its password, in both roles and without their rights", async () => {
    release("first-password");
    expect(await connectsWith("first-password")).toBe(true);

    const owner = new pg.Client({ connectionString: inject("ownerDatabaseUrl") });
    await owner.connect();
    try {
      const { rows } = await owner.query<{ rolinherit: boolean; roles: string[] }>(
        `select r.rolinherit, array(select g.rolname from pg_auth_members m join pg_roles g on g.oid = m.roleid where m.member = r.oid order by 1)::text[] as roles
         from pg_roles r where r.rolname = $1`,
        [LOGIN],
      );
      expect(rows[0]).toEqual({ rolinherit: false, roles: ["app_runtime", "app_system"] });
    } finally {
      await owner.end();
    }
  });

  it("can run again, and then sets the password of the secret", async () => {
    release("first-password");
    release("second-password");
    expect(await connectsWith("second-password")).toBe(true);
    expect(await connectsWith("first-password")).toBe(false);
  });
});
