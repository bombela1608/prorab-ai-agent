import { POSTAL_CODE_MAX, POSTAL_CODES_MAX, postalCodeOf } from "@/modules/schedule/postal-codes";

// The postal codes of a location on /settings/locations (PILOT-F8.3, #454): pasted as a list, wrong ones marked.

/** What is wrong with one code of the list; null if nothing is. */
export type CodeProblem = "format" | "zip4" | "too_long" | "taken";

export interface CheckedCode {
  code: string;
  problem: CodeProblem | null;
  /** The location that lists the code already, for "taken". */
  takenBy?: string;
}

/** Codes are separated by new lines, commas, semicolons or tabs. */
const SEPARATORS = /[\n\r,;\t]+/;

/** A US ZIP code, or a ZIP+4. */
const US_LIKE = /^\d{5}(-\d{4})?$/;

/** Digits, maybe with a dash. Pieces like this with spaces between them, as "98101 98102", are several codes. */
const DIGITS = /^\d[\d-]*$/;

/** Postal codes that the page knows by country. Others are checked by length and characters only. */
const FORMATS: Record<string, RegExp> = {
  US: /^\d{5}$/,
  CA: /^[A-Z]\d[A-Z] \d[A-Z]\d$/,
};

/** Letters, digits, one space or dash between them: what a postal code of any country is made of. */
const ANY_COUNTRY = /^[A-Z0-9]+([ -][A-Z0-9]+)*$/;

/** A Canadian code typed without its space, as K1A0B1. */
const CA_WITHOUT_SPACE = /^([A-Z]\d[A-Z])(\d[A-Z]\d)$/;

/**
 * The codes of a pasted list, written as they are stored, each once, in the order given. Empty pieces are skipped.
 * In the US and Canada a code without its usual space gets it, so the customer's code is found in the list.
 */
export function splitPasted(text: string, country: string): string[] {
  const codes: string[] = [];
  for (const piece of text.split(SEPARATORS)) {
    const code = postalCodeOf(piece);
    if (code === "") continue;
    const parts = code.split(" ");
    if (parts.length > 1 && parts.every((part) => DIGITS.test(part))) codes.push(...parts);
    else codes.push(country.toUpperCase() === "CA" ? code.replace(CA_WITHOUT_SPACE, "$1 $2") : code);
  }
  return [...new Set(codes)];
}

/** Marks the wrong codes: a format that the country does not use, too long, or listed by another location. */
export function checkCodes(codes: readonly string[], country: string, takenBy: ReadonlyMap<string, string>): CheckedCode[] {
  const format = FORMATS[country.toUpperCase()] ?? ANY_COUNTRY;
  return codes.map((code) => {
    if (code.length > POSTAL_CODE_MAX) return { code, problem: "too_long" };
    // A ZIP+4 in the list would match only that one block; the five digits match all of them.
    if (country.toUpperCase() === "US" && US_LIKE.test(code) && code.length > 5) return { code, problem: "zip4" };
    if (!format.test(code)) return { code, problem: "format" };
    const other = takenBy.get(code);
    if (other !== undefined) return { code, problem: "taken", takenBy: other };
    return { code, problem: null };
  });
}

/** True if the list holds more codes than an area may. */
export const tooMany = (codes: readonly string[]): boolean => codes.length > POSTAL_CODES_MAX;

/** The list as it is shown in the field: one code per line. */
export const listText = (codes: readonly string[]): string => codes.join("\n");

/** A service area as the page reads it. */
export interface AreaRow {
  id: string;
  version: number;
  name: string;
  location: { id: string; name: string; archivedAt?: string | null };
  postalCodes: readonly string[];
}

/**
 * The area that the page edits for a location: the first by name. The page makes one area per location; more come
 * only from the API, and their codes still count for bookings.
 */
export function areaOf(areas: readonly AreaRow[], locationId: string): AreaRow | null {
  return [...areas].filter((area) => area.location.id === locationId).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))[0] ?? null;
}

/** The codes listed by other locations, with the name of the location, from the areas the page reads. */
export function codesOfOthers(areas: readonly AreaRow[], locationId: string): Map<string, string> {
  const taken = new Map<string, string>();
  for (const area of areas) {
    // Areas of archived locations do not count, as on the server.
    if (area.location.id === locationId || area.location.archivedAt) continue;
    for (const code of area.postalCodes) if (!taken.has(code)) taken.set(code, area.location.name);
  }
  return taken;
}
