// PILOT-I4: database changes work with the old and the new version of the code. A release runs the migrations first,
// while the old version still answers (scripts/release.ts), and going back starts an old image on the new database.
// So a migration may add, but not take away or change what the old code reads and writes. Prisma names every column it
// reads and writes, so a dropped or renamed column breaks the old code at once, and a new required column without a
// default breaks its inserts.
//
// Taking something away is the second step of a change: a later migration, once no released version uses it. Such a
// migration says why in a line `-- old-code-safe: <reason>`, and a reviewer checks the reason.

/** The line that lets a migration take something away, with the reason. */
export const SAFE_MARK = /^--[ \t]*old-code-safe:[ \t]*\S/m;

/**
 * The last migration that was released before this check: older ones ran in production already and are not checked.
 * Change it only if a released migration has to be checked again.
 */
export const CHECKED_AFTER = "20261222090000_demo_old_copies";

export interface Problem {
  statement: string;
  reason: string;
}

const name = String.raw`"?([A-Za-z_][\w]*)"?`;

/** The statements of a migration, without comments. Good enough for what Prisma writes and our hand-written SQL. */
function statementsOf(sql: string): string[] {
  return sql
    .replace(/--[^\n]*/g, "")
    .replace(/\$\$[\s\S]*?\$\$/g, "$$$$")
    .split(";")
    .map((statement) => statement.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/** The statements of the migration that the old code may not survive, with why. Empty if the migration is safe. */
export function oldCodeProblems(sql: string): Problem[] {
  if (SAFE_MARK.test(sql)) return [];
  const statements = statementsOf(sql);
  // Tables and columns that this migration makes: the old code does not know them, so changing them is safe.
  const newTables = new Set(statements.flatMap((statement) => [...statement.matchAll(new RegExp(String.raw`CREATE TABLE (?:IF NOT EXISTS )?${name}`, "gi"))].map((match) => match[1].toLowerCase())));
  const newColumns = new Set(
    statements.flatMap((statement) => {
      const table = new RegExp(String.raw`^ALTER TABLE (?:ONLY )?${name}`, "i").exec(statement)?.[1].toLowerCase();
      return table ? [...statement.matchAll(new RegExp(String.raw`ADD COLUMN (?:IF NOT EXISTS )?${name}`, "gi"))].map((match) => `${table}.${match[1].toLowerCase()}`) : [];
    }),
  );
  // Columns that get a default in this migration: the inserts of the old code, which leave them out, still work.
  const defaulted = new Set(
    statements.flatMap((statement) => {
      const table = new RegExp(String.raw`^ALTER TABLE (?:ONLY )?${name}`, "i").exec(statement)?.[1].toLowerCase();
      if (!table) return [];
      const added = [...statement.matchAll(new RegExp(String.raw`ADD COLUMN (?:IF NOT EXISTS )?${name} ([^,]*)`, "gi"))].filter((match) => /\bDEFAULT\b/i.test(match[2]));
      const set = [...statement.matchAll(new RegExp(String.raw`ALTER COLUMN ${name} SET DEFAULT\b`, "gi"))];
      return [...added, ...set].map((match) => `${table}.${match[1].toLowerCase()}`);
    }),
  );
  const problems: Problem[] = [];
  const add = (statement: string, reason: string) => problems.push({ statement, reason });
  for (const statement of statements) {
    if (/^DROP TABLE\b/i.test(statement)) add(statement, "drops a table that the old code reads");
    if (/\bRENAME\b/i.test(statement)) add(statement, "renames what the old code names");
    if (/^DROP TYPE\b/i.test(statement)) add(statement, "drops a type that the old code writes");
    const table = new RegExp(String.raw`^ALTER TABLE (?:ONLY )?${name}`, "i").exec(statement)?.[1].toLowerCase();
    if (!table || newTables.has(table)) continue;
    if (/\bDROP COLUMN\b/i.test(statement)) add(statement, "drops a column that the old code reads");
    for (const match of statement.matchAll(new RegExp(String.raw`ALTER COLUMN ${name} (SET NOT NULL|(?:SET DATA )?TYPE\b)`, "gi"))) {
      const column = `${table}.${match[1].toLowerCase()}`;
      const required = match[2].toUpperCase().includes("NOT NULL");
      // A column of this migration: the old code does not write it, but its inserts leave it out, so a required one needs a default.
      if (newColumns.has(column)) {
        if (required && !defaulted.has(column)) add(statement, `makes the column ${match[1]} that it adds required without a default, so inserts of the old code fail`);
        continue;
      }
      add(statement, required ? "makes a column required that the old code may leave empty" : "changes the type of a column that the old code writes");
    }
    for (const match of statement.matchAll(new RegExp(String.raw`ADD COLUMN (?:IF NOT EXISTS )?${name} ([^,]*)`, "gi"))) {
      if (/\bNOT NULL\b/i.test(match[2]) && !/\bDEFAULT\b/i.test(match[2])) add(statement, `adds the required column ${match[1]} without a default, so inserts of the old code fail`);
    }
  }
  return problems;
}
