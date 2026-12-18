// `npm run company:change -- <slug> --reason <text> [--name <name>] [--country <code>] [--currency <code>]`: our support
// changes the name, country or currency of a company on its request (MVP-B2). See "Changing a company" in docs/operations.md.
import { parseArgs } from "node:util";
import { changeCompanyDetails, OPERATOR_PERMISSION } from "@/modules/company/support";
import { executeCommand } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import { newId } from "@/platform/ids";
import { findCompany } from "@/platform/tenancy";

const USAGE = "npm run company:change -- <slug> --reason <text> [--name <name>] [--country <code>] [--currency <code>]";

async function main() {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // Without the file the environment alone is used.
  }
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { name: { type: "string" }, country: { type: "string" }, currency: { type: "string" }, reason: { type: "string" } },
  });
  const slug = positionals[0];
  if (!slug || positionals.length > 1) {
    console.error(`Give the address of one company: ${USAGE}`);
    process.exit(1);
  }
  const company = await findCompany(slug);
  if (!company) {
    console.error(`No company has the address ${slug}.`);
    process.exit(1);
  }

  const context: RequestContext = {
    tenantId: company.id,
    // Support works for no person of the company, so the actor has no id. The reason in the audit log names the request.
    actor: { type: "support", id: null },
    requestId: newId(),
    now: new Date(),
    can: (permission) => permission === OPERATOR_PERMISSION,
  };
  const input = { legalName: values.name, country: values.country, currency: values.currency, reason: values.reason ?? "" };
  const result = await executeCommand(changeCompanyDetails, context, input, { idempotencyKey: newId() });
  if (!result.ok) {
    for (const error of result.errors) {
      console.error(`${error.code}${error.reason ? ` (${error.reason})` : ""}: ${error.message}${error.details ? ` ${JSON.stringify(error.details)}` : ""}`);
    }
    process.exit(1);
  }
  const { before, after, changed } = result.value;
  if (changed.length === 0) {
    console.log(`Nothing changed: ${slug} already has these values.`);
  } else {
    for (const key of changed) console.log(`${key}: ${before[key]} -> ${after[key]}`);
    console.log(`${slug} is changed. The audit log has the entry tenant.details_changed.`);
  }
  process.exit(0);
}

void main();
