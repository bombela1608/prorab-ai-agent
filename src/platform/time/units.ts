// Lengths of time in milliseconds. One home for them, so no module defines its own (#137). Without imports, so pages,
// the mock API and the server can all use them.

export const SECOND_MS = 1000;
export const MINUTE_MS = 60 * SECOND_MS;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;
