// Rules of the look of a company for its customers: PILOT-B4 in docs/milestones/pilot/backend.md and /settings/brand of
// PILOT-F4. The PDFs and emails of #418 read the same values.

/** Longest display name. See "Texts" in docs/milestones/README.md#values. */
export const DISPLAY_NAME_MAX = 200;
/** Characters a display name may not have: line breaks and other control characters. The name goes into email headers and PDFs (#418). */
export const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;
/**
 * A display name may not have `@`: it is the sender name of the emails of the company, and with `@` it can look like
 * another address, such as "billing@bank.example" (#571, decided by the team on 2026-12-22).
 */
export const EMAIL_SIGN = "@";
/** Largest logo: 1 MB. */
export const LOGO_MAX_BYTES = 1024 * 1024;
/** A logo is a PNG or JPEG file. SVG is refused: it can carry script. */
export const LOGO_TYPES = ["image/png", "image/jpeg"] as const;
export type LogoType = (typeof LOGO_TYPES)[number];
export const isLogoType = (value: string): value is LogoType => (LOGO_TYPES as readonly string[]).includes(value);

/** A color is written as #RRGGBB. */
export const COLOR = /^#[0-9A-Fa-f]{6}$/;
/** The key of the main color in `tenant_branding.colors`. */
export const PRIMARY_COLOR_KEY = "primary";

/** The least contrast of white text on the main color; below it the text on the color is dark. WCAG AA for text. */
export const WHITE_TEXT_MIN_CONTRAST = 4.5;

const channel = (value: number) => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** The relative luminance of a #RRGGBB color, from 0 for black to 1 for white (WCAG 2). */
export function luminance(color: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => channel(Number.parseInt(color.slice(at, at + 2), 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast of white with a color, from 1 to 21. */
export const contrastWithWhite = (color: string) => 1.05 / (luminance(color) + 0.05);

/** The text on the main color: white, or dark when white does not stand out enough. */
export const textOnColor = (color: string): "light" | "dark" => (contrastWithWhite(color) >= WHITE_TEXT_MIN_CONTRAST ? "light" : "dark");
