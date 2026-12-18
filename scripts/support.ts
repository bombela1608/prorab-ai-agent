// What the support scripts share: the company of an address, the context of support, and the output of a result.
import { OPERATOR_PERMISSION } from "@/modules/company/support";
import { executeCommand, type Command, type CommandResult } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import { newId } from "@/platform/ids";
import { findCompany, type Company } from "@/platform/tenancy";

/** Reads .env.local if it exists. Online the release task gives the environment. */
export function loadLocalEnvironment() {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // Without the file the environment alone is used.
  }
}

/** The company with this address, or the end of the script with a message. */
export async function companyOrExit(slug: string | undefined, usage: string): Promise<Company> {
  if (!slug) {
    console.error(`Give the address of one company: ${usage}`);
    process.exit(1);
  }
  const company = await findCompany(slug);
  if (!company) {
    console.error(`No company has the address ${slug}.`);
    process.exit(1);
  }
  return company;
}

/** Runs a command as support for the company, with a new idempotency key. */
export function runAsSupport<Input, Value>(command: Command<Input, Value>, company: Company, input: unknown): Promise<CommandResult<Value>> {
  const context: RequestContext = {
    tenantId: company.id,
    // Support works for no person of the company, so the actor has no id. The reason in the audit log names the request.
    actor: { type: "support", id: null },
    requestId: newId(),
    now: new Date(),
    can: (permission) => permission === OPERATOR_PERMISSION,
  };
  return executeCommand(command, context, input, { idempotencyKey: newId() });
}

/** Prints the errors of a refused command and ends the script. */
export function exitWithErrors(result: { errors: { code: string; reason?: string; message: string; details?: Record<string, unknown> }[] }): never {
  for (const error of result.errors) {
    console.error(`${error.code}${error.reason ? ` (${error.reason})` : ""}: ${error.message}${error.details ? ` ${JSON.stringify(error.details)}` : ""}`);
  }
  process.exit(1);
}
