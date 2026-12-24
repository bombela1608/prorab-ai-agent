import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { createCompany } from "../../../test/companies";
import { asPurge, asSystem, findCompany, inNewCompany, readOnlyScope, TenantScopeError, withTenant } from "./index";

const databaseUrl = inject("databaseUrl");
const database = createDatabase(databaseUrl);
const owner = createDatabase(inject("ownerDatabaseUrl"));

let alpha: { id: string; slug: string };
let beta: { id: string; slug: string };
let demo: { id: string; slug: string };

const HOURS = { weekly: { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] }, exceptions: [] };

async function addRows(tenantId: string, name: string) {
  await withTenant(
    tenantId,
    async (tx) => {
      await tx.location.create({ data: { id: newId(), tenantId, name, timeZone: "UTC", businessHours: HOURS } });
      await tx.tenantSetting.create({ data: { id: newId(), tenantId, key: "onboarding.closed", value: true } });
    },
    { database },
  );
}

beforeAll(async () => {
  alpha = await createCompany(database);
  beta = await createCompany(database);
  await addRows(alpha.id, "Alpha North");
  await addRows(beta.id, "Beta North");
  demo = await createCompany(database);
  await addRows(demo.id, "Demo North");
  await owner.tenant.update({ where: { id: demo.id }, data: { isDemo: true } });
});

afterAll(async () => {
  await database.$disconnect();
  await owner.$disconnect();
});

/**
 * All company tables, read from the catalog, so a new table is checked without a change of this test. A company table
 * has `tenant_id not null` (docs/data-model.md, "Tenant scope"); global tables, such as user_session, may name a company.
 */
async function companyTables(): Promise<string[]> {
  const rows = await owner.$queryRaw<{ table_name: string }[]>`
    select c.table_name from information_schema.columns c
    join information_schema.tables t on t.table_name = c.table_name and t.table_schema = c.table_schema
    where c.table_schema = 'public' and c.column_name = 'tenant_id' and c.is_nullable = 'NO' and t.table_type = 'BASE TABLE'
    order by c.table_name`;
  return rows.map((r) => r.table_name);
}

describe("company tables", () => {
  it("all have forced row-level security and a policy for app_runtime", async () => {
    const tables = await companyTables();
    expect(tables.length).toBeGreaterThan(0);
    const rows = await owner.$queryRaw<{ name: string; enabled: boolean; forced: boolean; policies: bigint }[]>`
      select c.relname as name, c.relrowsecurity as enabled, c.relforcerowsecurity as forced,
        (select count(*) from pg_policies p where p.tablename = c.relname and 'app_runtime' = any(p.roles)) as policies
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = any(${tables})`;
    const missing = rows.filter((r) => !r.enabled || !r.forced || r.policies === BigInt(0)).map((r) => r.name);
    expect(missing, "tables without forced row-level security or without a policy").toEqual([]);
  });

  it("all let app_purge delete rows only of a company in purging, and read only tenant_id", async () => {
    const tables = await companyTables();
    const rows = await owner.$queryRaw<{ name: string; qual: string | null }[]>`
      select c.relname as name, (select p.qual from pg_policies p where p.tablename = c.relname and 'app_purge' = any(p.roles)) as qual
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = any(${tables})`;
    const missing = rows.filter((r) => r.qual !== "(tenant_id = app_purging_tenant_id())").map((r) => r.name);
    expect(missing, "company tables without the policy of the purge").toEqual([]);
    const readable = await owner.$queryRaw<{ name: string; column: string }[]>`
      select table_name as name, column_name as column from information_schema.column_privileges
      where grantee = 'app_purge' and privilege_type = 'SELECT' and table_name = any(${tables})
        and column_name not in ('tenant_id', 'entity_type', 'action')`;
    expect(readable, "columns of company tables that app_purge may read").toEqual([]);
  });

  it("reference other company tables only together with tenant_id", async () => {
    const tables = await companyTables();
    const references = await owner.$queryRaw<{ name: string; source: string; target: string; columns: string[] }[]>`
      select con.conname as name, src.relname as source, tgt.relname as target,
        array(select a.attname::text from unnest(con.conkey) k join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k) as columns
      from pg_constraint con
      join pg_class src on src.oid = con.conrelid
      join pg_class tgt on tgt.oid = con.confrelid
      where con.contype = 'f' and src.relname = any(${tables}) and tgt.relname = any(${tables})`;
    const wrong = references.filter((r) => !r.columns.includes("tenant_id")).map((r) => `${r.source}.${r.name} -> ${r.target}`);
    expect(wrong, "references between company tables without tenant_id").toEqual([]);
  });

  it("return zero rows without a company, and refuse writes", async () => {
    const client = new Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      for (const table of await companyTables()) {
        await client.query("begin");
        await client.query("set local role app_runtime");
        const { rows } = await client.query(`select count(*)::int as n from ${table}`);
        await client.query("rollback");
        expect(rows[0].n, `rows of ${table} without a company`).toBe(0);
      }
      await client.query("begin");
      await client.query("set local role app_runtime");
      await expect(
        client.query("insert into location (id, tenant_id, name, time_zone, business_hours) values ($1, $2, 'X', 'UTC', '{}')", [
          newId(),
          alpha.id,
        ]),
      ).rejects.toThrow(/row-level security/);
      await client.query("rollback");
    } finally {
      await client.end();
    }
  });

  it("cannot be read by the application login outside withTenant and asSystem", async () => {
    await expect(database.location.count()).rejects.toThrow(/permission denied/);
  });
});

describe("withTenant", () => {
  it("lets two companies, one after the other on one connection, never see each other's rows", async () => {
    // One connection in the pool, so both transactions use the same connection.
    const single = createDatabase(databaseUrl, { maxConnections: 1 });
    try {
      const seen: string[][] = [];
      for (const company of [alpha, beta, alpha]) {
        seen.push(
          await withTenant(company.id, async (tx) => (await tx.location.findMany()).map((l) => l.tenantId), { database: single }),
        );
      }
      expect(new Set(seen[0])).toEqual(new Set([alpha.id]));
      expect(new Set(seen[1])).toEqual(new Set([beta.id]));
      expect(new Set(seen[2])).toEqual(new Set([alpha.id]));
    } finally {
      await single.$disconnect();
    }
  });

  it("sees only its own company in the tenant table", async () => {
    const tenants = await withTenant(alpha.id, (tx) => tx.tenant.findMany(), { database });
    expect(tenants.map((t) => t.id)).toEqual([alpha.id]);
  });

  it("refuses to write a row of another company", async () => {
    await expect(
      withTenant(
        alpha.id,
        (tx) => tx.location.create({ data: { id: newId(), tenantId: beta.id, name: "Wrong", timeZone: "UTC", businessHours: HOURS } }),
        { database },
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("uses the same transaction for a call inside a call for the same company", async () => {
    const same = await withTenant(
      alpha.id,
      async (outer) => withTenant(alpha.id, async (inner) => inner === outer, { database }),
      { database },
    );
    expect(same).toBe(true);
  });

  it("throws for another company inside a call", async () => {
    await expect(
      withTenant(alpha.id, () => withTenant(beta.id, async () => null, { database }), { database }),
    ).rejects.toBeInstanceOf(TenantScopeError);
  });

  it("throws for an id that is not a UUID", async () => {
    await expect(withTenant("alpha'; drop table tenant; --", async () => null, { database })).rejects.toBeInstanceOf(TenantScopeError);
  });
});

/**
 * Every table that app_runtime may read, from the catalog, so a new table is checked without a change of this test.
 * Tables of other test files, such as `test_event_result`, start with `test_` and are left out.
 */
async function runtimeTables(): Promise<string[]> {
  const rows = await owner.$queryRaw<{ name: string }[]>`
    select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege('app_runtime', c.oid, 'SELECT') and left(c.relname, 5) <> 'test_'
    order by 1`;
  return rows.map((r) => r.name);
}

/** Of these tables, those with row-level security: the tables of companies. */
async function securedTables(tables: string[]): Promise<string[]> {
  const rows = await owner.$queryRaw<{ name: string }[]>`
    select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity and c.relname = any(${tables})`;
  const secured = new Set(rows.map((r) => r.name));
  return tables.filter((table) => secured.has(table));
}

/** The number of rows of each table that the role sees in the company, read on the application login. */
async function rowsSeen(role: string, tenantId: string, tables: string[]): Promise<Record<string, number>> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const seen: Record<string, number> = {};
    for (const table of tables) {
      await client.query("begin");
      await client.query("select set_config('role', $1, true), set_config('app.tenant_id', $2, true)", [role, tenantId]);
      const { rows } = await client.query(`select count(*)::int as n from ${table}`);
      await client.query("rollback");
      seen[table] = rows[0].n;
    }
    return seen;
  } finally {
    await client.end();
  }
}

// PILOT-B11, Done when 4: app_demo selects where app_runtime selects, only in a company with is_demo, and has no other right.
describe("app_demo", () => {
  it("may select every table that app_runtime may select, and do nothing else", async () => {
    const tables = await runtimeTables();
    expect(tables).toEqual(expect.arrayContaining(["tenant", "app_user", "location", "tenant_setting"]));
    const rights = await owner.$queryRaw<{ name: string; select: boolean; other: boolean }[]>`
      select c.relname as name, has_table_privilege('app_demo', c.oid, 'SELECT') as select,
        has_table_privilege('app_demo', c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') as other
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'v', 'm') and left(c.relname, 5) <> 'test_'`;
    expect(rights.filter((r) => tables.includes(r.name) && !r.select).map((r) => r.name), "tables that app_runtime reads and app_demo does not").toEqual([]);
    expect(rights.filter((r) => r.select && !tables.includes(r.name)).map((r) => r.name), "tables that only app_demo reads").toEqual([]);
    expect(rights.filter((r) => r.other).map((r) => r.name), "tables that app_demo may change").toEqual([]);
    const columns = await owner.$queryRaw<{ name: string }[]>`
      select distinct table_name as name from information_schema.column_privileges where grantee = 'app_demo' and privilege_type <> 'SELECT'`;
    expect(columns, "columns that app_demo may change").toEqual([]);
    const policies = await owner.$queryRaw<{ name: string; cmd: string }[]>`
      select tablename as name, cmd from pg_policies where 'app_demo' = any(roles) and cmd <> 'SELECT'`;
    expect(policies, "policies of app_demo for a change").toEqual([]);
  });

  it("sees in the demo company what app_runtime sees there, and nothing in any other company", async () => {
    const tables = await runtimeTables();
    const runtime = await rowsSeen("app_runtime", demo.id, tables);
    expect(runtime.location).toBeGreaterThan(0);
    expect(await rowsSeen("app_demo", demo.id, tables)).toEqual(runtime);
    // Global tables without row-level security, such as the catalog integration_provider, belong to no company.
    const other = await rowsSeen("app_demo", alpha.id, await securedTables(tables));
    expect(Object.entries(other).filter(([, n]) => n > 0).map(([table]) => table), "tables that app_demo reads in a real company").toEqual([]);
  });
});

describe("withTenant with readOnly", () => {
  it("reads the demo company", async () => {
    const names = await withTenant(demo.id, async (tx) => (await tx.location.findMany()).map((l) => l.name), { database, readOnly: true });
    expect(names).toEqual(["Demo North"]);
    expect(await withTenant(demo.id, (tx) => tx.tenant.findUniqueOrThrow({ where: { id: demo.id } }), { database, readOnly: true })).toMatchObject({ isDemo: true });
  });

  it("reads nothing of a company without is_demo", async () => {
    const seen = await withTenant(alpha.id, async (tx) => ({ tenants: await tx.tenant.count(), locations: await tx.location.count() }), { database, readOnly: true });
    expect(seen).toEqual({ tenants: 0, locations: 0 });
  });

  // PILOT-B11, Done when 3: with no check in the code, the database refuses the write.
  it("lets the database refuse every write", async () => {
    const write = (tx: Parameters<Parameters<typeof withTenant>[1]>[0]) =>
      tx.location.create({ data: { id: newId(), tenantId: demo.id, name: "Written", timeZone: "UTC", businessHours: HOURS } });
    await expect(withTenant(demo.id, write, { database, readOnly: true })).rejects.toThrow(/permission denied/);
    await expect(withTenant(demo.id, (tx) => tx.tenant.update({ where: { id: demo.id }, data: { legalName: "Changed" } }), { database, readOnly: true })).rejects.toThrow(/permission denied/);
    await expect(withTenant(demo.id, (tx) => tx.tenantSetting.deleteMany(), { database, readOnly: true })).rejects.toThrow(/permission denied/);
    // A call without the option inside a read-only one stays read-only.
    await expect(withTenant(demo.id, () => withTenant(demo.id, write, { database }), { database, readOnly: true })).rejects.toThrow(/permission denied/);
    expect(await owner.location.count({ where: { tenantId: demo.id } })).toBe(1);
  });

  it("throws inside a call for the same company that may write", async () => {
    await expect(withTenant(demo.id, () => withTenant(demo.id, async () => null, { database, readOnly: true }), { database })).rejects.toBeInstanceOf(
      TenantScopeError,
    );
  });

  it("changes nothing without the option: app_runtime writes in the demo company", async () => {
    const id = newId();
    await withTenant(demo.id, (tx) => tx.location.create({ data: { id, tenantId: demo.id, name: "Runtime", timeZone: "UTC", businessHours: HOURS } }), { database });
    await owner.location.delete({ where: { id } });
  });
});

// PILOT-B11.3: a request of a demo session runs in readOnlyScope, so code that passes no option still reads as app_demo.
describe("readOnlyScope", () => {
  it("makes every withTenant inside it read-only", async () => {
    const write = (tx: Parameters<Parameters<typeof withTenant>[1]>[0]) =>
      tx.location.create({ data: { id: newId(), tenantId: demo.id, name: "Written", timeZone: "UTC", businessHours: HOURS } });
    await expect(readOnlyScope(() => withTenant(demo.id, write, { database }))).rejects.toThrow(/permission denied/);
    expect(await readOnlyScope(() => withTenant(alpha.id, (tx) => tx.location.count(), { database }))).toBe(0);
    expect(await readOnlyScope(() => withTenant(demo.id, (tx) => tx.location.count(), { database }))).toBe(1);
    await expect(readOnlyScope(() => inNewCompany(newId(), async () => {}, async () => null, { database }))).rejects.toBeInstanceOf(TenantScopeError);
  });

  it("ends with its function", async () => {
    await readOnlyScope(async () => null);
    expect(await withTenant(alpha.id, (tx) => tx.location.count(), { database })).toBe(1);
  });
});

describe("asSystem and findCompany", () => {
  it("find a company by slug and return null for an unknown slug", async () => {
    expect(await findCompany(alpha.slug, { database })).toMatchObject({ id: alpha.id, slug: alpha.slug, status: "active" });
    expect(await findCompany("nobody-has-this-slug", { database })).toBeNull();
  });

  it("cannot read company tables", async () => {
    await expect(asSystem((tx) => tx.location.count(), { database })).rejects.toThrow(/permission denied/);
  });

  it("throws inside withTenant", async () => {
    await expect(withTenant(alpha.id, () => asSystem(async () => null, { database }), { database })).rejects.toBeInstanceOf(
      TenantScopeError,
    );
  });
});

// #137: asPurge did not enter the scope, so a nested call opened a second transaction unnoticed.
describe("asPurge", () => {
  it("throws for withTenant or asSystem inside it", async () => {
    const purgeLogin = createDatabase(inject("purgeDatabaseUrl"));
    try {
      await expect(asPurge(alpha.id, purgeLogin, () => withTenant(alpha.id, async () => null, { database }))).rejects.toBeInstanceOf(TenantScopeError);
      await expect(asPurge(alpha.id, purgeLogin, () => asSystem(async () => null, { database }))).rejects.toBeInstanceOf(TenantScopeError);
    } finally {
      await purgeLogin.$disconnect();
    }
  });
});
