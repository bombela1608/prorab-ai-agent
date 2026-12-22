// Applies all migrations to an empty PostgreSQL and fails if the result differs from prisma/schema.prisma.
import { execFileSync } from "node:child_process";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import pg from "pg";
import { IMAGES } from "../test/containers";

/**
 * The tables where the role app_demo has the wrong rights (PILOT-B11): it must select every table that app_runtime
 * selects, through a policy where row-level security is on, and change none. A new company table that skips
 * apply_tenant_policy shows here.
 */
export async function demoRoleProblems(client: pg.ClientBase): Promise<string[]> {
  const { rows } = await client.query<{ name: string; problem: string }>(`
      select c.relname as name, case
          when not has_table_privilege('app_demo', c.oid, 'SELECT') then 'app_runtime may select it, app_demo may not'
          when c.relrowsecurity and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and 'app_demo' = any(p.roles))
            then 'it has row-level security and no policy for app_demo'
        end as problem
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege('app_runtime', c.oid, 'SELECT')
      union all
      select c.relname, 'app_demo may change it' from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and has_table_privilege('app_demo', c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
      union all
      select distinct table_name, 'app_demo may change a column of it' from information_schema.column_privileges
      where grantee = 'app_demo' and privilege_type <> 'SELECT'
      union all
      select tablename, 'app_demo has a policy for ' || cmd from pg_policies where 'app_demo' = any(roles) and cmd <> 'SELECT'
      order by 1`);
  return rows.filter((row) => row.problem !== null).map((row) => `${row.name}: ${row.problem}`);
}

async function main() {
  const postgres = await new PostgreSqlContainer(IMAGES.postgres).start();
  // Both settings point to the container, so .env.local can never send the check to another database.
  const env = { ...process.env, DATABASE_URL: postgres.getConnectionUri(), MIGRATION_DATABASE_URL: postgres.getConnectionUri() };
  try {
    execFileSync("npx", ["prisma", "migrate", "deploy"], { env, stdio: "pipe" });
    // Exit code 2 means a difference. Rules added by hand, such as policies, are not part of the Prisma schema and are not compared.
    execFileSync(
      "npx",
      ["prisma", "migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code"],
      { env, stdio: "inherit" },
    );
    console.log("Migrations: they apply to an empty database and match prisma/schema.prisma.");
  } catch {
    console.error("Migrations: they fail or differ from prisma/schema.prisma. Create a migration with `npx prisma migrate dev`.");
    process.exitCode = 1;
    await postgres.stop();
    return;
  }
  const client = new pg.Client({ connectionString: postgres.getConnectionUri() });
  try {
    await client.connect();
    const problems = await demoRoleProblems(client);
    if (problems.length > 0) {
      console.error(`Migrations: the role app_demo has wrong rights. Make company tables with apply_tenant_policy (docs/multi-tenancy.md#isolation).\n${problems.join("\n")}`);
      process.exitCode = 1;
    } else {
      console.log("Migrations: app_demo reads every table that app_runtime reads, and changes nothing.");
    }
  } finally {
    await client.end();
    await postgres.stop();
  }
}

if (process.argv[1]?.endsWith("check-migrations.ts")) void main();
