import type { CSSProperties, ReactNode } from "react";
import { COLOR, textOnColor } from "@/modules/branding/rules";
import { formatPhone } from "./format";
import { t } from "./messages";

/** The company as its customers see it: the `company` of the portal schema. */
export interface PortalCompany {
  displayName: string;
  logoUrl: string | null;
  /** The main color as #RRGGBB, or null for the brand color of ProRab. */
  primaryColor: string | null;
  phone: string | null;
}

export interface PortalShellProps {
  company: PortalCompany;
  /** The tabs of a signed-in customer, below the header (PILOT-F6). Without it the frame is that of a link page. */
  nav?: ReactNode;
  children: ReactNode;
}

/** Text on the main color: white (--color-surface), or dark (--color-text) when white does not stand out enough. */
// Not var(--color-on-brand): the shell sets that very property, and a property that names itself has no value.
const TEXT_ON = { light: "var(--color-surface)", dark: "var(--color-text)" } as const;

/**
 * The colors of the company for everything inside the shell: bg-brand and text-on-brand take them, so buttons and the
 * header show the company. A value that is no color keeps the brand color of ProRab.
 */
export function companyColors(primaryColor: string | null): CSSProperties {
  if (!primaryColor || !COLOR.test(primaryColor)) return {};
  return {
    "--color-brand": primaryColor,
    "--color-brand-hover": primaryColor,
    "--color-focus": primaryColor,
    "--color-on-brand": TEXT_ON[textOnColor(primaryColor)],
  } as CSSProperties;
}

/**
 * Customer frame with the company's name, logo and color, the tabs of a signed-in customer if given, and the company's
 * phone at the bottom. Works without JavaScript. See docs/ui/components.md#portalshell.
 */
export function PortalShell({ company, nav, children }: PortalShellProps) {
  return (
    <div className="flex min-h-screen flex-col bg-page font-body text-text" style={companyColors(company.primaryColor)}>
      <header className="bg-brand text-on-brand">
        <div className="mx-auto flex w-full max-w-2xl items-center gap-3 px-4 py-3">
          {company.logoUrl && (
            // A logo from the file store with a signed link; next/image would need the store host in its settings.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={company.logoUrl} alt={t("portal.logoAlt", { name: company.displayName })} className="h-10 w-auto max-w-40 rounded bg-surface object-contain p-1" />
          )}
          <p className="text-lg font-semibold">{company.displayName}</p>
        </div>
      </header>
      {nav}
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-6">{children}</main>
      {company.phone && (
        <footer className="mx-auto w-full max-w-2xl px-4 pb-6 text-base text-text-muted">
          {t("portal.questions")}{" "}
          <a href={`tel:${company.phone}`} className="font-medium text-text underline">
            {t("portal.call", { phone: formatPhone(company.phone) })}
          </a>
        </footer>
      )}
    </div>
  );
}
