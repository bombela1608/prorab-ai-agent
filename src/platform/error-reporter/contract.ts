import { describe, expect, it } from "vitest";
import { AppError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { runWithRequestId } from "@/platform/request";
import type { ErrorReport, ErrorReporter } from "./index";

export interface ErrorReporterHarness {
  reporter: ErrorReporter;
  /** The last report that reached the service, or undefined. */
  last(): ErrorReport | undefined;
  version: string;
}

/** Tests that every ErrorReporter adapter must pass. */
export function errorReporterContract(name: string, harness: () => ErrorReporterHarness) {
  describe(`ErrorReporter contract: ${name}`, () => {
    it("reports code, causes, company, version and the request id", () => {
      const { reporter, last, version } = harness();
      const tenantId = newId();
      const requestId = newId();
      const cause = Object.assign(new Error("connection reset for anna@example.com"), { code: "ECONNRESET" });
      const error = new AppError("INTERNAL", "Saving failed", { cause });
      runWithRequestId(requestId, () => reporter.report(error, { tenantId }));
      expect(last()).toMatchObject({
        name: "AppError",
        code: "INTERNAL",
        message: "Saving failed",
        causes: [{ name: "Error", code: "ECONNRESET" }],
        version,
        tenantId,
        requestId,
      });
      // Messages of causes come from other services and often repeat personal data, such as an address.
      expect(JSON.stringify(last())).not.toContain("anna@example.com");
    });

    it("accepts a thrown value that is not an Error", () => {
      const { reporter, last } = harness();
      expect(() => reporter.report("plain text")).not.toThrow();
      expect(last()?.message).toBe("plain text");
    });
  });
}
