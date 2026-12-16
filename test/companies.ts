import type { Database } from "@/platform/db";
import { newId } from "@/platform/ids";
import { asSystem } from "@/platform/tenancy";

/** Creates an active company for a test and returns its id and slug. */
export async function createCompany(database: Database, overrides: { slug?: string } = {}) {
  const id = newId();
  const slug = overrides.slug ?? `test-${id.slice(-12)}`;
  await asSystem(
    (tx) =>
      tx.tenant.create({
        data: {
          id,
          slug,
          legalName: `Company ${slug}`,
          industry: "home_services",
          status: "active",
          country: "US",
          timeZone: "America/Los_Angeles",
          currency: "USD",
        },
      }),
    { database },
  );
  return { id, slug };
}
