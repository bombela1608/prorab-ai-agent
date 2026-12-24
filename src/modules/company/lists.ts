// Fixed lists and the address rule of a new company. See "Decided" in docs/milestones/mvp/backend.md#mvp-b3-sign-up-and-sign-in.

/** Industries of a company. The choice changes nothing in the MVP. */
export const INDUSTRIES = ["service_and_maintenance", "retail", "hospitality", "logistics", "manufacturing", "professional_services", "other"] as const;
export type Industry = (typeof INDUSTRIES)[number];

/** Currencies a company can choose: only those with two decimals, because amounts are stored in cents. */
export const CURRENCIES = ["USD", "CAD", "MXN", "EUR", "GBP", "CHF", "SEK", "NOK", "DKK", "PLN", "CZK", "AUD", "NZD", "SGD", "HKD", "ZAR", "BRL", "INR", "AED"] as const;

/** The currency the company form suggests. The product starts with US dollars (docs/milestones/README.md). */
export const SUGGESTED_CURRENCY = "USD";
/** The country the company form suggests when the browser tells none. */
export const SUGGESTED_COUNTRY = "US";

/** ISO 3166-1 alpha-2 codes, the form of `tenant.country`. */
export const COUNTRIES = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH " +
  "CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP " +
  "GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR " +
  "LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF " +
  "PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ " +
  "TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW"
).split(" ");

/** Shortest and longest address of a company on the platform. */
export const SLUG_MIN_LENGTH = 3;
export const SLUG_MAX_LENGTH = 40;
/** Lowercase letters, digits and hyphens, starting with a letter. */
export const SLUG_PATTERN = /^[a-z][a-z0-9-]*$/;
/**
 * Each address also becomes the hostname `{slug}.<platform>` in the pilot. The names of our own hosts stay free,
 * and so do names that mail clients, browsers and sign-in look up by hostname, such as `autodiscover` and `wpad`, and
 * words that stand for no value, so a link built without its company cannot reach a real one (#240).
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  "account", "admin", "api", "app", "assets", "auth", "autoconfig", "autodiscover", "billing", "cdn", "docs", "help", "hooks",
  "id", "login", "mail", "mta-sts", "none", "null", "ops", "security", "sso", "staging", "static", "status", "support", "t",
  "undefined", "widget", "wpad", "www",
]);

/** The address of the demo company (PILOT-B11). */
const DEMO_SLUG = "demo";

/**
 * True for `demo` and every address that starts with `demo-`. The demo company and its copies use `demo`,
 * `demo-<yyyymmdd>` and `demo-old-<yyyymmdd>` (PILOT-B11), so no real company can take the address of a future copy.
 * Other addresses that start with demo, such as `demolition-pros`, are free (the owner decided, 2026-12-22).
 */
export function isDemoSlug(slug: string): boolean {
  return slug === DEMO_SLUG || slug.startsWith(`${DEMO_SLUG}-`);
}

/**
 * The start of the address of each company that `npm run ai:check` makes. Its cleanup deletes every company whose
 * address starts with it, so no real company can take such an address (review of #683).
 */
export const AI_CHECK_SLUG_PREFIX = "ai-check-";

/** Why an address cannot be used, or null if its form is right. Whether it is free only the server knows. */
export function slugProblem(slug: string): "required" | "invalid" | "reserved" | null {
  if (!slug) return "required";
  if (slug.length < SLUG_MIN_LENGTH || slug.length > SLUG_MAX_LENGTH || !SLUG_PATTERN.test(slug)) return "invalid";
  if (RESERVED_SLUGS.has(slug) || isDemoSlug(slug) || slug.startsWith(AI_CHECK_SLUG_PREFIX)) return "reserved";
  return null;
}

/** An address made from the company name: "Bright Home Services" gives `bright-home-services`. */
export function suggestSlug(name: string): string {
  const words = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[^a-z]+/, "");
  return words.slice(0, SLUG_MAX_LENGTH).replace(/-+$/, "");
}
