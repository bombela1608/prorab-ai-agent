// `npm run release:database`: the database part of a release (MVP-I5). The release task of infra/stack.ts runs it with
// the owner's login: it applies the migrations, then makes the logins of the application and of the purge job, or sets
// their passwords again. Locally docker/postgres/init.sql makes the same logins. The migrations make their roles.
import { spawnSync } from "node:child_process";
import pg from "pg";

/**
 * Each login belongs to the roles of its process without inheriting their rights (docs/multi-tenancy.md). A release
 * runs this with the release task of the stack before the update, so a login that the update adds has no settings yet
 * in that release. Such a login is `optional`: it is made by the next release.
 */
const LOGINS = [
  { user: "DATABASE_APP_USER", password: "DATABASE_APP_PASSWORD", roles: ["app_runtime", "app_system", "app_demo"], optional: false },
  { user: "DATABASE_PURGE_USER", password: "DATABASE_PURGE_PASSWORD", roles: ["app_purge"], optional: true },
] as const;

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. The release task of infra/stack.ts sets it.`);
  return value;
}

async function main() {
  const ownerUrl = required("MIGRATION_DATABASE_URL");
  const logins = LOGINS.flatMap((login) => {
    if (login.optional && !process.env[login.user] && !process.env[login.password]) {
      console.log(`${login.user} is not set yet: the next release makes this login.`);
      return [];
    }
    return [{ user: required(login.user), password: required(login.password), roles: login.roles }];
  });

  const migrate = spawnSync("npx", ["prisma", "migrate", "deploy"], { stdio: "inherit" });
  if (migrate.status !== 0) throw new Error(`The migrations failed with exit code ${migrate.status}.`);

  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    for (const { user, password, roles } of logins) {
      const login = client.escapeIdentifier(user);
      // CREATE ROLE takes no parameters; escapeLiteral quotes the password.
      await client.query(`DO $$ BEGIN CREATE ROLE ${login} LOGIN NOINHERIT; EXCEPTION WHEN duplicate_object THEN NULL; END $$`);
      await client.query(`ALTER ROLE ${login} WITH LOGIN NOINHERIT PASSWORD ${client.escapeLiteral(password)}`);
      await client.query(`GRANT ${roles.map((role) => client.escapeIdentifier(role)).join(", ")} TO ${login}`);
    }
  } finally {
    await client.end();
  }
  console.log(`Migrations applied; the logins ${logins.map((login) => login.user).join(" and ")} are ready.`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
