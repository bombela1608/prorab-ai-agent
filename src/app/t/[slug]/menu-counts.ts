// Counts beside the menu entries, such as the waiting conversations of the inbox (PILOT-F2).

/**
 * The result of a count of the menu, or null if its query fails: one count must not break every page of the company.
 * runOperation has already reported or logged the failure; "not found" for a missing permission also only hides it.
 */
export async function countOrNothing<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch {
    return null;
  }
}
