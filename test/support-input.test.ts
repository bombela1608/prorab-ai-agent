import { expect, it } from "vitest";
import { changeCompanyDetails } from "@/modules/company/support";
import type { Company } from "@/platform/tenancy";
import { runAsSupport } from "../scripts/support";

// #146: a support script gives its command the command's own input, so a renamed field fails `npm run check` instead of
// being dropped by the check of the input when support runs the script.

/** Never runs: `tsc --noEmit` checks it. */
function renamedField(company: Company) {
  // @ts-expect-error `name` is not a field of changeCompanyDetails; its field is `legalName`.
  return runAsSupport(changeCompanyDetails, company, { name: "Prorab LLC", reason: "Asked by email" });
}

it("takes the input of its command", () => {
  expect(typeof renamedField).toBe("function");
});
