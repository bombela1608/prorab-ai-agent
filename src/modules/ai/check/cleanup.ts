import { companyTablesInDeletionOrder } from "@/modules/company/purge";
import type { Database } from "@/platform/db";
import { CHECK_SLUG_PREFIX, CHECK_EMAIL_DOMAIN } from "./runner";

// Removing the companies of `npm run ai:check` from the database of .env.local (review of #683), so a shared database
// of development does not fill up. It needs the login of the migrations, which owns the tables and passes their rules
// of rows; the release has no such companies, so this never runs there.

/**
 * Deletes every company whose address starts with ai-check-, with all its rows, and the users of the check. Each
 * company is one transaction. Returns how many companies went. Cost per company: one delete per company table.
 */
export async function removeCheckCompanies(database: Database): Promise<number> {
  const companies = await database.tenant.findMany({ where: { slug: { startsWith: CHECK_SLUG_PREFIX } }, select: { id: true } });
  for (const { id } of companies) {
    await database.$transaction(async (tx) => {
      for (const table of await companyTablesInDeletionOrder(tx)) await tx.$executeRawUnsafe(`delete from "${table}" where tenant_id = $1::uuid`, id);
      await tx.$executeRaw`delete from auth_token where tenant_id = ${id}::uuid`;
      await tx.$executeRaw`delete from user_session where tenant_id = ${id}::uuid`;
      await tx.$executeRaw`delete from terms_acceptance where tenant_id = ${id}::uuid`;
      await tx.$executeRaw`delete from tenant where id = ${id}::uuid`;
    });
  }
  const users = await database.appUser.findMany({ where: { email: { endsWith: `@${CHECK_EMAIL_DOMAIN}` } }, select: { id: true } });
  for (const { id } of users) {
    await database.$transaction(async (tx) => {
      await tx.$executeRaw`delete from terms_acceptance where user_id = ${id}::uuid`;
      await tx.$executeRaw`delete from auth_identity where user_id = ${id}::uuid`;
      await tx.$executeRaw`delete from app_user where id = ${id}::uuid`;
    });
  }
  return companies.length;
}
