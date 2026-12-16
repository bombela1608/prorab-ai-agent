import { log } from "@/platform/log";
import { currentRequestId } from "@/platform/request";
import { toReport, type ErrorReport, type ErrorReporter } from "./index";

/** Reports errors as lines in the log. Online CloudWatch collects them. */
export function createLogErrorReporter(options: {
  version: string;
  write?: (report: ErrorReport) => void;
}): ErrorReporter {
  const write = options.write ?? ((report: ErrorReport) => log.error("Error reported", { report }));
  return {
    report(error, scope = {}) {
      try {
        write(toReport(error, options.version, { ...scope, requestId: scope.requestId ?? currentRequestId() }));
      } catch {
        // A failing report must not replace the error that it reports.
      }
    },
  };
}
