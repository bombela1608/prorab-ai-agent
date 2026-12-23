import type { Effect } from "@/platform/transitions";

// Effects of the rows of the lead workflow that belong to CRM (docs/state-machines.md#lead), PILOT-B10. The rows are
// in src/platform/transitions/definitions.ts; the quote rows of the lead have their effects in the quotes module.
//
// The tasks are loaded when an effect runs: their module loads the workflows, which load this file.
const tasks = () => import("@/modules/tasks/commands");

/**
 * A lost lead that is opened again gives its owner a task to follow it up. The version of the lead makes each opening
 * its own cause, so a lead lost and opened twice gives two tasks, and a repeated event one.
 */
export const reopenedTask: Effect = async ({ scope, record }) => {
  const name = String(record.contact_name ?? record.contact_email ?? record.contact_phone ?? "");
  await (await tasks()).makeSystemTask(scope, {
    cause: `lead_reopened:${record.id}:${record.version}`,
    title: { key: "tasks.system.leadReopened", values: { name } },
    subject: { type: "lead", id: record.id },
    assigneeId: typeof record.owner_membership_id === "string" ? record.owner_membership_id : null,
  });
};
