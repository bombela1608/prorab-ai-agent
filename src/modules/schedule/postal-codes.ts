// The postal codes of a service area (PILOT-B6.5, PILOT-F8.3): how they are written and how many fit. The page, the mock
// and the server share these rules. No server import here, so a page may use them.

/** The longest name of a service area, as other names in the catalog. */
export const AREA_NAME_MAX = 200;

/** The longest postal code. The longest in use have 10 characters (US ZIP+4, Brazil); a little room for others. */
export const POSTAL_CODE_MAX = 12;

/**
 * The most postal codes in one area. A large city has a few hundred; the list is read whole for each online booking,
 * so it stays small.
 */
export const POSTAL_CODES_MAX = 1_000;

/** A postal code as it is stored and compared: no space at the ends, one space inside at most, capital letters. */
export function postalCodeOf(text: string): string {
  return text.trim().replace(/\s+/g, " ").toUpperCase();
}
