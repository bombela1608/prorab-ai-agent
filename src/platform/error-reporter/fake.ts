import { currentRequestId } from "@/platform/request";
import { toReport, type ErrorReport, type ErrorReporter } from "./index";

export interface FakeErrorReporter extends ErrorReporter {
  readonly reports: ErrorReport[];
}

/** Error reporter in memory, for tests. */
export function createFakeErrorReporter(options: { version: string }): FakeErrorReporter {
  const reports: ErrorReport[] = [];
  return {
    reports,
    report(error, scope = {}) {
      reports.push(toReport(error, options.version, { ...scope, requestId: scope.requestId ?? currentRequestId() }));
    },
  };
}
