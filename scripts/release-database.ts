// `npm run release:database`: the database part of a release (MVP-I5). The release task of infra/stack.ts runs it with
// the owner's login: it applies the migrations, then makes the login of the application, or sets its password again.
// Locally docker/postgres/init.sql makes the same login. The migrations make its two roles (app_runtime, app_system).
import { spawnSync } from "node:child_process";
import pg from "pg";

/** The roles that the login of the application belongs to without inheriting their rights, as in docker/postgres/init.sql. */
const APP_ROLES = ["app_runtime", "app_system"] as const;

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. The release task of infra/stack.ts sets it.`);
  return value;
}

async function main() {
  const ownerUrl = required("MIGRATION_DATABASE_URL");
  const appUser = required("DATABASE_APP_USER");
  const appPassword = required("DATABASE_APP_PASSWORD");

  const migrate = spawnSync("npx", ["prisma", "migrate", "deploy"], { stdio: "inherit" });
  if (migrate.status !== 0) throw new Error(`The migrations failed with exit code ${migrate.status}.`);

  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    const login = client.escapeIdentifier(appUser);
    const roles = APP_ROLES.map((role) => client.escapeIdentifier(role)).join(", ");
    // CREATE ROLE takes no parameters; escapeLiteral quotes the password.
    await client.query(`DO $$ BEGIN CREATE ROLE ${login} LOGIN NOINHERIT; EXCEPTION WHEN duplicate_object THEN NULL; END $$`);
    await client.query(`ALTER ROLE ${login} WITH LOGIN NOINHERIT PASSWORD ${client.escapeLiteral(appPassword)}`);
    await client.query(`GRANT ${roles} TO ${login}`);
  } finally {
    await client.end();
  }
  console.log(`Migrations applied; the login ${appUser} is ready.`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
