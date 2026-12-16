import { v7, validate, version } from "uuid";

/** Returns a new id: a UUID of version 7, so ids sort by the time they were made. */
export function newId(): string {
  return v7();
}

/** Returns true if the value is a UUID of any version. */
export function isUuid(value: string): boolean {
  return validate(value);
}

/** Returns true if the value is a UUID of version 7. */
export function isUuidV7(value: string): boolean {
  return validate(value) && version(value) === 7;
}
