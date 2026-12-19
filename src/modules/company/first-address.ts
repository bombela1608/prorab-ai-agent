import { LOCATION_NAME_MAX } from "./location-input";

// The address of the first location, asked for when a company is created (owner's decision on #234, 2026-12-19), so
// the first invoice has it. workspaceCreate and the mock API check it the same way.

/** An address as AddressInput gives it. */
export interface AddressValues {
  line1: string;
  line2?: string | null;
  city: string;
  region: string;
  postalCode: string;
  country: string;
}

/** The parts of an address that must be filled in, as locationSave needs them too (addressSchema of ./location-input). */
const ADDRESS_REQUIRED = ["line1", "city", "region", "postalCode"] as const;
const ADDRESS_TEXTS = [...ADDRESS_REQUIRED, "line2"] as const;

export interface AddressProblem {
  part: (typeof ADDRESS_TEXTS)[number] | "country";
  reason: "required" | "too_long" | "country_mismatch";
  message: string;
}

/** What is wrong with the address of a company in `country`: a missing or too long part, or another country. */
export function addressProblems(address: AddressValues, country: string): AddressProblem[] {
  const problems: AddressProblem[] = [];
  for (const part of ADDRESS_TEXTS) {
    const value = address[part]?.trim() ?? "";
    if (!value && part !== "line2") problems.push({ part, reason: "required", message: "Fill in this part of the address." });
    else if (value.length > LOCATION_NAME_MAX) problems.push({ part, reason: "too_long", message: "This part of the address is too long." });
  }
  if (address.country !== country) problems.push({ part: "country", reason: "country_mismatch", message: "The address must be in the country of the company." });
  return problems;
}

/** The address as the location stores it: trimmed, without an empty second line. */
export function cleanAddress(address: AddressValues): AddressValues {
  return {
    line1: address.line1.trim(),
    line2: address.line2?.trim() || null,
    city: address.city.trim(),
    region: address.region.trim(),
    postalCode: address.postalCode.trim(),
    country: address.country,
  };
}
