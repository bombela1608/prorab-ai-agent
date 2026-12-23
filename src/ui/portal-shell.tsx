import type { CSSProperties, ReactNode } from "react";
import { COLOR, textOnColor } from "@/modules/branding/rules";
import { t } from "./messages";

/** Text on the main color: white (--color-on-brand), or dark (--color-text) when white does not stand out enough. */
const TEXT_ON = { light: "var(--color-on-brand)", dark: "var(--color-text)" } as const;
/** Without a main color customers see the brand color of ProRab, which takes white text. */
const DEFAULT_COLORS: CSSProperties = { backgroundColor: "var(--color-brand)", color: TEXT_ON.light };

/** The company as its portal shows it: `company` of docs/api/graphql/portal.graphql. */
export interface PortalCompany {
  displayName: string;
  logoUrl: string | null;
  primaryColor: string | null;
}

/**
 * The colors of the main color of a company with the text on it, for the band of the shell and the main button. The text
 * is dark when white would have a contrast below 4.5:1 (PILOT-F4, decided).
 */
export function companyColors(primaryColor: string | null): CSSProperties {
  if (!primaryColor || !COLOR.test(primaryColor)) return DEFAULT_COLORS;
  return { backgroundColor: primaryColor, color: TEXT_ON[textOnColor(primaryColor)] };
}

export interface PortalShellProps {
  company: PortalCompany;
  children: ReactNode;
}

/**
 * The frame of the pages for customers, in the name, logo and color of the company, not of the platform. Signed out:
 * the pages of links have no tabs; the signed-in portal adds them with PILOT-F6. See docs/ui/components.md#portalshell.
 */
export function PortalShell({ company, children }: PortalShellProps) {
  return (
    <div className="flex min-h-screen flex-col bg-page font-body text-text">
      <header className="px-4 py-3" style={companyColors(company.primaryColor)} data-testid="portal-band">
        <p className="mx-auto flex max-w-2xl items-center gap-3 text-lg font-semibold">
          {company.logoUrl && (
            // A logo from the file store; next/image would need the store host in its settings.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={company.logoUrl} alt={t("portal.logoAlt", { name: company.displayName })} className="h-10 w-auto max-w-40 rounded bg-surface object-contain p-1" />
          )}
          {company.displayName}
        </p>
      </header>
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-6">{children}</main>
    </div>
  );
}
