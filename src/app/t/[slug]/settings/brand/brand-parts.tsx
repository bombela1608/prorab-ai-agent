import { COLOR, textOnColor } from "@/modules/branding/rules";
import { t } from "@/ui/messages";

/** Text on the main color: white (--color-on-brand), or dark (--color-text) when white does not stand out enough. */
const TEXT_ON = { light: "var(--color-on-brand)", dark: "var(--color-text)" } as const;
/** Without a main color customers see the brand color of ProRab, which takes white text. */
const DEFAULT_LOOK = { backgroundColor: "var(--color-brand)", tone: "light" } as const;

export interface BrandPreviewProps {
  displayName: string;
  /** The address of the logo picture: a download link, or a data: link of a file not saved yet. */
  logoSrc: string | null;
  /** The main color as #RRGGBB, or null for the default. A value that is not a color yet shows the default. */
  primaryColor: string | null;
}

/**
 * How customers see the company on a quote: the logo and name on the main color, and a button in that color. The text
 * on the color is dark when white text would not stand out enough (contrast below 4.5:1).
 */
export function BrandPreview({ displayName, logoSrc, primaryColor }: BrandPreviewProps) {
  const chosen = primaryColor && COLOR.test(primaryColor) ? primaryColor : null;
  const tone = chosen ? textOnColor(chosen) : DEFAULT_LOOK.tone;
  const colors = { backgroundColor: chosen ?? DEFAULT_LOOK.backgroundColor, color: TEXT_ON[tone] };
  const name = displayName.trim() || t("brand.previewNoName");
  return (
    <section aria-labelledby="brand-preview-title" className="flex flex-col gap-2">
      <h2 id="brand-preview-title" className="text-lg font-semibold text-text">
        {t("brand.previewTitle")}
      </h2>
      <div className="overflow-hidden rounded-card border border-border bg-surface" data-testid="brand-preview">
        <div className="flex items-center gap-3 p-4" style={colors} data-text={tone}>
          {logoSrc && (
            // A logo from the file store or a data: link; next/image would need the store host in its settings.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoSrc} alt={t("brand.logoAlt", { name })} className="h-10 w-auto max-w-40 rounded bg-surface object-contain p-1" />
          )}
          <span className="text-lg font-semibold">{name}</span>
        </div>
        <div className="flex flex-col gap-3 p-4">
          <p className="text-base text-text">{t("brand.previewText")}</p>
          <span className="inline-flex min-h-control-touch lg:min-h-control w-fit items-center rounded-control px-4 font-medium" style={colors} data-text={tone}>
            {t("brand.previewButton")}
          </span>
        </div>
      </div>
    </section>
  );
}
