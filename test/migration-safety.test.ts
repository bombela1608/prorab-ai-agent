import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { oldCodeProblems } from "../scripts/migration-safety";

// PILOT-I4 (#461): database changes work with the old and the new version of the code.

const reasons = (sql: string) => oldCodeProblems(sql).map((problem) => problem.reason);

describe("old code on the new database", () => {
  it("lets a migration add tables, optional columns, columns with a default, and indexes", () => {
    expect(
      reasons(`
        CREATE TABLE "shift" ("id" UUID NOT NULL, "name" TEXT NOT NULL, CONSTRAINT "shift_pkey" PRIMARY KEY ("id"));
        ALTER TABLE "shift" ALTER COLUMN "name" SET DATA TYPE VARCHAR(200);
        ALTER TABLE "lead" ADD COLUMN "note" TEXT, ADD COLUMN "score" INTEGER NOT NULL DEFAULT 0;
        CREATE INDEX "lead_score_idx" ON "lead"("tenant_id", "score");
        UPDATE lead SET score = 1 WHERE note IS NOT NULL;`),
    ).toEqual([]);
  });

  it("lets a migration fill a column it adds, then make it required", () => {
    expect(
      reasons(`
        ALTER TABLE "lead" ADD COLUMN "last_activity_at" TIMESTAMPTZ(3);
        UPDATE lead SET last_activity_at = updated_at;
        ALTER TABLE "lead" ALTER COLUMN "last_activity_at" SET NOT NULL, ALTER COLUMN "last_activity_at" SET DEFAULT CURRENT_TIMESTAMP;`),
    ).toEqual([]);
  });

  it("refuses a column it adds and then makes required without a default, as inserts of the old code leave it out", () => {
    expect(
      reasons(`ALTER TABLE "lead" ADD COLUMN "last_activity_at" TIMESTAMP(3);
        UPDATE "lead" SET "last_activity_at" = "created_at";
        ALTER TABLE "lead" ALTER COLUMN "last_activity_at" SET NOT NULL;`),
    ).toEqual(["makes the column last_activity_at that it adds required without a default, so inserts of the old code fail"]);
  });

  it("refuses what the old code cannot survive", () => {
    expect(reasons(`DROP TABLE "quote";`)).toEqual(["drops a table that the old code reads"]);
    expect(reasons(`ALTER TABLE "lead" DROP COLUMN "need";`)).toEqual(["drops a column that the old code reads"]);
    expect(reasons(`ALTER TABLE "lead" RENAME COLUMN "need" TO "needs";`)).toEqual(["renames what the old code names"]);
    expect(reasons(`ALTER TYPE "lead_status" RENAME VALUE 'new' TO 'fresh';`)).toEqual(["renames what the old code names"]);
    expect(reasons(`ALTER TABLE "lead" ALTER COLUMN "need" SET NOT NULL;`)).toEqual(["makes a column required that the old code may leave empty"]);
    expect(reasons(`ALTER TABLE "lead" ALTER COLUMN "need" TYPE INTEGER USING 0;`)).toEqual(["changes the type of a column that the old code writes"]);
    expect(reasons(`ALTER TABLE "lead" ADD COLUMN "score" INTEGER NOT NULL;`)).toEqual(["adds the required column score without a default, so inserts of the old code fail"]);
  });

  it("lets the later step take away, with the reason in the migration", () => {
    expect(reasons(`-- old-code-safe: no released version reads lead.need since 2026-12-30\nALTER TABLE "lead" DROP COLUMN "need";`)).toEqual([]);
    // A mark without a reason does not count.
    expect(reasons(`-- old-code-safe:\nALTER TABLE "lead" DROP COLUMN "need";`)).toEqual(["drops a column that the old code reads"]);
  });

  it("finds nothing in the migrations released so far", () => {
    const migrations = readdirSync("prisma/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory());
    for (const migration of migrations) {
      expect([migration.name, reasons(readFileSync(`prisma/migrations/${migration.name}/migration.sql`, "utf8"))]).toEqual([migration.name, []]);
    }
  });
});
