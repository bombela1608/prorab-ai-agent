import { z } from "zod";
import { businessHoursSchema } from "./business-hours";

// The input of locationSave. The command and the mock API check it the same way.

/** Longest name and address line of a location. See "Texts" in docs/milestones/README.md#values. */
export const LOCATION_NAME_MAX = 200;

/** A time zone that Intl knows, such as America/Los_Angeles. */
export const timeZone = z.string().refine((value) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
});

export const addressSchema = z
  .object({
    line1: z.string().trim().min(1).max(LOCATION_NAME_MAX),
    line2: z.string().trim().max(LOCATION_NAME_MAX).nullish(),
    city: z.string().trim().min(1).max(LOCATION_NAME_MAX),
    region: z.string().trim().min(1).max(LOCATION_NAME_MAX),
    postalCode: z.string().trim().min(1).max(LOCATION_NAME_MAX),
    country: z.string().regex(/^[A-Z]{2}$/),
  })
  .strict();

export const locationInput = z
  .object({
    name: z.string().trim().min(1).max(LOCATION_NAME_MAX),
    address: addressSchema,
    timeZone,
    businessHours: businessHoursSchema,
  })
  .strict();

