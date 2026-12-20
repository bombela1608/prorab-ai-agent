import { notFound } from "next/navigation";
import { mockEnabled } from "@/mocks/api";
import { ROLE_NAMES } from "@/mocks/roles";
import { safeReturnTo } from "@/platform/pages/return-to";
import { AuthShell } from "@/ui/auth-shell";
import { t } from "@/ui/messages";

/** Role choice of the mock: signs in the example login with a role in alpha. Exists only with MOCK_API=1. */
export default async function MockSignIn({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!mockEnabled()) notFound();
  const { next, locations } = await searchParams;
  // ?locations=north,south signs in a member limited to those locations of alpha (#182).
  const limited = typeof locations === "string" && locations.trim() !== "" ? locations : null;
  const back = safeReturnTo(typeof next === "string" ? next : null) ?? "/t/alpha";
  return (
    <AuthShell title={t("mock.title")}>
      <p className="mb-4 text-base text-text-muted">{t("mock.intro")}</p>
      <form method="post" action="/mock/session" className="flex flex-col gap-4">
        <input type="hidden" name="next" value={back} />
        {limited && (
          <>
            <input type="hidden" name="locations" value={limited} />
            <p className="text-base text-text-muted">{t("mock.limited", { locations: limited })}</p>
          </>
        )}
        <div className="flex flex-col gap-1">
          <label htmlFor="role" className="text-base font-medium">
            {t("mock.role")}
          </label>
          <select id="role" name="role" defaultValue="Owner" className="min-h-control rounded-control border border-border-input bg-surface px-3 text-base">
            {ROLE_NAMES.map((role) => (
              <option key={role} value={role}>
                {role}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="min-h-control rounded-control bg-brand px-4 font-medium text-on-brand hover:bg-brand-hover">
          {t("mock.signIn")}
        </button>
      </form>
    </AuthShell>
  );
}
