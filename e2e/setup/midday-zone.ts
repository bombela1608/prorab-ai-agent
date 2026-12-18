// The time zone in which it is about midday now. A visit must lie within the opening hours of one day, so a setup that
// plans visits from now in a company open all day would fail shortly before midnight; in this zone it never does.

const MIDDAY_HOUR = 12;

/**
 * A fixed IANA zone such as Etc/GMT-5 (UTC+5). The sign of Etc zones is the opposite of the offset; they reach from
 * UTC-12 to UTC+14, so every offset from -11 to +12 exists.
 */
export function middayZone(now = Date.now()): string {
  const offset = MIDDAY_HOUR - new Date(now).getUTCHours();
  if (offset === 0) return "Etc/GMT";
  return offset > 0 ? `Etc/GMT-${offset}` : `Etc/GMT+${-offset}`;
}
