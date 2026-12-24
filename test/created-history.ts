import { existsSync, readFileSync } from "node:fs";
import { Client } from "pg";

// #622: after the whole run, every record with a status must have exactly one `created` row in its history. A file
// that left a record without one was caught before only when transitions.test.ts happened to run after it.

/** The event of the first row of a history, as CREATED_EVENT of src/platform/transitions. */
const CREATED = "created";
/** How many wrong records the failure lists; more say only how many there are. */
const LISTED_AT_MOST = 50;

/** The test file of each company, as test/company-log.ts noted it. */
function companyFiles(log: string): Map<string, string> {
  if (!existsSync(log)) return new Map();
  const lines = readFileSync(log, "utf8").split("\n").filter(Boolean);
  return new Map(lines.map((line) => JSON.parse(line) as { id: string; file: string }).map((entry) => [entry.id, entry.file]));
}

interface Wrong {
  table: string;
  id: string;
  tenant_id: string;
  created: number;
}

/**
 * The records with a status that have no `created` row, or more than one. The tables are those that history names and
 * that have a status, so this needs no workflow. Two queries: the tables, then one for all of them.
 */
export async function wrongCreatedRows(databaseUrl: string): Promise<Wrong[]> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const tables = await client.query<{ table_name: string; owned: boolean }>(
      `select c.table_name, exists (select 1 from information_schema.columns t where t.table_schema = 'public' and t.table_name = c.table_name and t.column_name = 'tenant_id') as owned
       from information_schema.columns c
       where c.table_schema = 'public' and c.column_name = 'status' and c.table_name in (select distinct entity_type from state_transition)
       order by c.table_name`,
    );
    if (tables.rows.length === 0) return [];
    // The tenant comes first in the index of history; a company is its own tenant.
    const parts = tables.rows.map(({ table_name: table, owned }, index) => {
      const tenant = owned ? "r.tenant_id" : "r.id";
      return `select $${index + 2}::text as "table", r.id::text as id, ${tenant}::text as tenant_id, count(s.id)::int as created
        from "${table}" r
        left join state_transition s on s.tenant_id = ${tenant} and s.entity_type = $${index + 2} and s.entity_id = r.id and s.event = $1
        group by r.id, ${tenant} having count(s.id) <> 1`;
    });
    const wrong = await client.query<Wrong>(
      parts.join("\nunion all\n"),
      [CREATED, ...tables.rows.map((row) => row.table_name)],
    );
    return wrong.rows;
  } finally {
    await client.end();
  }
}

/** The failure for the wrong records: table, id and the test file when a helper noted the company. */
export function createdRowsMessage(wrong: Wrong[], log: string): string {
  const files = companyFiles(log);
  const lines = wrong.slice(0, LISTED_AT_MOST).map((row) => {
    const file = files.get(row.tenant_id) ?? "file not known: the company was not made by test/companies.ts or test/staff.ts";
    const what = row.created === 0 ? `no ${CREATED} row` : `${row.created} ${CREATED} rows`;
    return `  ${row.table} ${row.id}: ${what} (company ${row.tenant_id}, ${file})`;
  });
  const more = wrong.length > LISTED_AT_MOST ? [`  … and ${wrong.length - LISTED_AT_MOST} more`] : [];
  return [
    `${wrong.length} record(s) with a status do not have exactly one ${CREATED} row in their history. Write them with their row, as the commands do (test/history.ts createdWith):`,
    ...lines,
    ...more,
  ].join("\n");
}
