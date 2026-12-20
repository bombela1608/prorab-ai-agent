import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/core";
// The metadata is passed by hand: the default entry of the package loses it when tsx loads it as CommonJS, as the
// worker and the reader of import files run (PILOT-B9).
import metadata from "libphonenumber-js/min/metadata";
import { emailProblem, normalEmail } from "@/modules/identity/rules";

// Rules of customers and leads that the server and the pages share. See MVP-B6 in docs/milestones/mvp/backend.md.

/** Longest name; longest need, note and reason. See "Texts" in docs/milestones/README.md#values. */
export const CRM_NAME_MAX = 200;
export const CRM_TEXT_MAX = 2000;

/** The reasons of "not a request", as the lead workflow names them. */
export const DISQUALIFY_REASONS = ["spam", "duplicate", "not_served"] as const;
export type DisqualifyReason = (typeof DISQUALIFY_REASONS)[number];

/** The stages of a new company, with the lead status of each. MVP-B6, decided. */
export const DEFAULT_STAGES = [
  { name: "New", leadStatus: "new" },
  { name: "Contacted", leadStatus: "contacted" },
  { name: "Qualified", leadStatus: "qualified" },
  { name: "Quoted", leadStatus: "quoted" },
  { name: "Won", leadStatus: "won" },
  { name: "Lost", leadStatus: "lost" },
] as const;

/** The stage of the leads with a sent quote (PILOT-B4). Pipelines made before it get it with their first sent quote. */
export const QUOTED_STAGE = { name: "Quoted", leadStatus: "quoted" } as const;

/** Name of the pipeline of a new company. */
export const DEFAULT_PIPELINE = "Main pipeline";

/** The sources of a new company. Website, Referral and Other are `manual`: a member chooses them by hand. */
export const DEFAULT_SOURCES = [
  { name: "Phone", kind: "phone" },
  { name: "Email", kind: "email" },
  { name: "Website", kind: "manual" },
  { name: "Referral", kind: "manual" },
  { name: "Other", kind: "manual" },
] as const;

/**
 * A phone as E.164, such as +14155550133. A number without a country code is read as one of the company's country.
 * Null if it is not a possible phone number.
 */
export function normalPhone(value: string, country: string): string | null {
  const phone = parsePhoneNumberFromString(value.trim(), country as CountryCode, metadata);
  return phone && phone.isPossible() ? phone.number : null;
}

/** An email in lower case, or null if it is not an email. */
export function normalContactEmail(value: string): string | null {
  const email = normalEmail(value);
  return emailProblem(email) ? null : email;
}

/** The value of a contact as it is compared: E.164 for phones, lower case for emails, trimmed for others. */
export function normalContact(kind: string, value: string, country: string): string | null {
  if (kind === "phone") return normalPhone(value, country);
  if (kind === "email") return normalContactEmail(value);
  return value.trim() || null;
}

/** The digits of a search, to find a phone by a part of it. Empty if the search has fewer than three digits. */
export function searchDigits(search: string): string {
  const digits = search.replace(/\D/g, "");
  return digits.length >= 3 ? digits : "";
}
