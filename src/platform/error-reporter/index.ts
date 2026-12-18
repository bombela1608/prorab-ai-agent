import { config } from "@/platform/config";
import { createFakeErrorReporter } from "./fake";
import { createLogErrorReporter } from "./log";

/** What a report carries besides the error. It never contains personal data. */
export interface ErrorScope {
  tenantId?: string;
  requestId?: string;
}

/** A report as the adapter received it, after the error was made safe to store. */
export interface ErrorReport {
  name: string;
  message: string;
  /** Code of an AppError, if the error has one. */
  code?: string;
  stack?: string;
  /**
   * Names and codes of the causes, the nearest first. Their messages are left out: they come from other services and
   * often repeat personal data, such as an email address.
   */
  causes: { name: string; code?: string }[];
  version: string;
  tenantId?: string;
  requestId?: string;
}

export interface ErrorReporter {
  /** Reports a defect. It never throws, so a report cannot hide the error that caused it. */
  report(error: unknown, scope?: ErrorScope): void;
}

/** The code of an error, if it has one as text. */
const codeOf = (error: Error): string | undefined => {
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
};

/** Turns any thrown value into a report, with the chain of its causes. */
export function toReport(error: unknown, version: string, scope: ErrorScope = {}): ErrorReport {
  const asError = error instanceof Error ? error : new Error(String(error));
  const causes: ErrorReport["causes"] = [];
  let cause = asError.cause;
  // Causes can form a loop; a few levels always hold the useful part.
  const MAX_CAUSES = 5;
  while (cause !== undefined && causes.length < MAX_CAUSES) {
    const c = cause instanceof Error ? cause : new Error(String(cause));
    const code = codeOf(c);
    causes.push(code ? { name: c.name, code } : { name: c.name });
    cause = c.cause;
  }
  return {
    name: asError.name,
    message: asError.message,
    code: codeOf(asError),
    stack: asError.stack,
    causes,
    version,
    tenantId: scope.tenantId,
    requestId: scope.requestId,
  };
}

let current: ErrorReporter | undefined;

/** Returns the error reporter that ERRORS_ADAPTER selects. */
export function errorReporter(): ErrorReporter {
  if (!current) {
    const settings = config();
    current =
      settings.ERRORS_ADAPTER === "log"
        ? createLogErrorReporter({ version: settings.APP_VERSION })
        : createFakeErrorReporter({ version: settings.APP_VERSION });
  }
  return current;
}
