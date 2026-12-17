import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AccountCompaniesDocument } from "@/generated/graphql/account";
import { requireAccount, runOperation } from "@/platform/pages";
import { AuthShell } from "@/ui/auth-shell";
import { t } from "@/ui/messages";
import { ACCOUNT_PATHS, START_PARAM } from "../paths";

export const metadata: Metadata = { title: t("account.companies.title") };

const companyHref = (slug: string) => `/t/${encodeURIComponent(slug)}`;

/**
 * The companies of the login. Right after sign-in (`?start=1`) no company leads to the company form and one company
 * opens it; otherwise the list shows.
 * Cost: one operation, `AccountCompanies`.
 */
export default async function CompaniesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const context = await requireAccount();
  const start = (await searchParams)[START_PARAM] !== undefined;
  const { account } = await runOperation(context, AccountCompaniesDocument, {}, { surface: "account" });
  const memberships = account.memberships.filter((membership) => membership.status !== "REMOVED" && membership.status !== "INVITED");
  const active = memberships.filter((membership) => membership.status === "ACTIVE");
  if (start && memberships.length === 0) redirect(ACCOUNT_PATHS.newCompany);
  if (start && memberships.length === 1 && active.length === 1) redirect(companyHref(active[0].tenantSlug));

  return (
    <AuthShell title={t("account.companies.title")}>
      <div className="flex flex-col gap-6">
        {memberships.length === 0 ? (
          <p className="text-base text-text-muted">{t("account.companies.empty")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
            {memberships.map((membership) => (
              <li key={membership.id}>
                {membership.status === "ACTIVE" ? (
                  <Link href={companyHref(membership.tenantSlug)} className="flex min-h-control-touch flex-col justify-center px-4 py-3 hover:bg-surface-muted">
                    <span className="font-medium">{membership.tenantName}</span>
                    <span className="text-sm text-text-muted">{membership.roleName}</span>
                  </Link>
                ) : (
                  <div className="flex min-h-control-touch flex-col justify-center px-4 py-3 text-text-muted">
                    <span className="font-medium">{membership.tenantName}</span>
                    <span className="text-sm">{t("account.companies.suspended")}</span>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <Link href={ACCOUNT_PATHS.newCompany} className="inline-flex min-h-control items-center justify-center rounded-control bg-brand px-4 font-medium text-on-brand hover:bg-brand-hover">
          {t("account.companies.create")}
        </Link>
        <AccountLinks />
      </div>
    </AuthShell>
  );
}

/** "My account" and sign-out, below the list. */
function AccountLinks() {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
      <Link href={ACCOUNT_PATHS.me} className="font-medium text-brand underline">
        {t("account.companies.myAccount")}
      </Link>
      <form method="post" action="/auth/sign-out">
        <button type="submit" className="min-h-control font-medium text-text-muted underline hover:text-text">
          {t("account.companies.signOut")}
        </button>
      </form>
    </div>
  );
}
