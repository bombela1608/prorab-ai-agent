import type { Database } from "@/platform/db";
import { newId } from "@/platform/ids";
import { provisionCompany } from "@/modules/company";
import { noteCompany } from "./company-log";

/** Creates an active company with its history for a test and returns its id and slug. */
export async function createCompany(database: Database, overrides: { slug?: string } = {}) {
  const id = newId();
  const slug = overrides.slug ?? `test-${id.slice(-12)}`;
  await noteCompany(id);
  return provisionCompany(
    { id, slug, legalName: `Company ${slug}`, industry: "home_services", country: "US", timeZone: "America/Los_Angeles", currency: "USD" },
    { database },
  );
}
