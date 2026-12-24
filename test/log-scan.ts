// PILOT-I4: what the log lines of a test hold, so a test can check that no personal data or secret is written there.
// Online CloudWatch keeps every line that the application writes to standard output and standard error (src/platform/log.ts).

/** A value that must never be in the log, with a label for the message of a failed test. */
export interface Secret {
  label: string;
  value: string;
}

/** A place in the log where a secret was found. */
export interface Finding {
  label: string;
  line: string;
}

const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug"] as const;

/**
 * Collects every line that is written through the console from now until `stop`, and still lets it through. Lines of
 * the log writer are JSON; other lines, such as of a library, are kept as they are.
 */
export function captureLogs(): { lines: string[]; stop: () => void } {
  const lines: string[] = [];
  const originals = CONSOLE_METHODS.map((name) => [name, console[name]] as const);
  for (const [name, original] of originals) {
    console[name] = (...args: unknown[]) => {
      lines.push(args.map((arg) => (typeof arg === "string" ? arg : arg instanceof Error ? `${arg.name}: ${arg.message}\n${arg.stack ?? ""}` : safeJson(arg))).join(" "));
      original.apply(console, args);
    };
  }
  return { lines, stop: () => originals.forEach(([name, original]) => (console[name] = original)) };
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** Ways a value can be written: as it is, in lowercase, and with JSON escaping, as a log line of JSON holds it. */
function formsOf(value: string): string[] {
  return [...new Set([value, value.toLowerCase(), JSON.stringify(value).slice(1, -1)])];
}

/** The secrets that appear in the lines, case ignored. A secret shorter than 4 characters is refused: it would match by chance. */
export function findSecrets(lines: readonly string[], secrets: readonly Secret[]): Finding[] {
  const findings: Finding[] = [];
  for (const secret of secrets) {
    if (secret.value.length < 4) throw new Error(`The secret "${secret.label}" is too short to search for.`);
    const forms = formsOf(secret.value).map((form) => form.toLowerCase());
    const line = lines.find((candidate) => forms.some((form) => candidate.toLowerCase().includes(form)));
    if (line !== undefined) findings.push({ label: secret.label, line });
  }
  return findings;
}
