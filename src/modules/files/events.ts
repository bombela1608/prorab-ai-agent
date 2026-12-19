import type { DomainEvent, EventBus } from "@/platform/events";
import { fileStore } from "@/platform/files";
import { uploadKeyOf } from "./keys";

/** A file passed its check and lies at its checked key. Published in the transaction of the attachment. */
export const FILE_CHECKED = "file.checked";

/**
 * Deletes the upload of a checked file. It runs after the attachment commits: deleted earlier, a rolled-back attachment
 * would leave a pending file whose content is gone. Deleting twice is no error, so a second delivery does no harm.
 * Cost: one delete in the file store.
 */
export async function deleteCheckedUpload(event: DomainEvent): Promise<void> {
  await fileStore().delete(uploadKeyOf(event.tenantId, event.entity.id));
}

/** Adds the handlers of this module to the event bus. The worker calls it once. */
export function registerFileHandlers(bus: EventBus): void {
  bus.on(FILE_CHECKED, deleteCheckedUpload);
}
