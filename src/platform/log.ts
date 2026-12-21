import { withoutLinkToken } from "@/platform/links/paths";
import { currentRequestId } from "@/platform/request";

type Level = "debug" | "info" | "warn" | "error";

const LEVEL_ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

// The level is read from the environment here, not from config(), so that a log line can be written before the settings are checked.
function lowestLevel(): Level {
  const value = process.env.LOG_LEVEL;
  return value === "debug" || value === "warn" || value === "error" ? value : "info";
}

/**
 * Writes one log line as JSON. Every line carries the request id, if there is one. A path of a customer link is written
 * without its token (PILOT-B4). Cost: one regular expression over the line.
 */
function write(level: Level, message: string, fields?: Record<string, unknown>): void {
  if (LEVEL_ORDER[level] < LEVEL_ORDER[lowestLevel()]) return;
  const line = withoutLinkToken(JSON.stringify({
    time: new Date().toISOString(),
    level,
    message,
    requestId: currentRequestId(),
    ...fields,
  }));
  if (level === "error" || level === "warn") console.error(line);
  else console.log(line);
}

export const log = {
  debug: (message: string, fields?: Record<string, unknown>) => write("debug", message, fields),
  info: (message: string, fields?: Record<string, unknown>) => write("info", message, fields),
  warn: (message: string, fields?: Record<string, unknown>) => write("warn", message, fields),
  error: (message: string, fields?: Record<string, unknown>) => write("error", message, fields),
};

/**
 * Name and code of an error, for a log line. The message stays out, because it can hold personal data such as an email
 * address. Report the whole error to errorReporter().
 */
export function errorFields(error: unknown): { errorName: string; errorCode?: string } {
  const asError = error instanceof Error ? error : new Error(String(error));
  const code = (asError as { code?: unknown }).code;
  return { errorName: asError.name, errorCode: typeof code === "string" ? code : undefined };
}
