// The event handlers of every module. The worker adds them to its event bus, and so does the build of the demo company.
import type { EventBus } from "@/platform/events";
import { registerAiHandlers } from "@/modules/ai";
import { registerConversationHandlers } from "@/modules/conversations";
import { registerFileHandlers } from "@/modules/files";
import { registerFinanceHandlers } from "@/modules/finance";
import { registerQuoteHandlers } from "@/modules/quotes/sending";
import { registerImportHandlers } from "@/modules/crm/import/job";
import { registerKnowledgeHandlers } from "@/modules/knowledge/processing";
import { registerMessageHandlers } from "@/modules/messages";
import { registerNotificationHandlers } from "@/modules/notifications";
import { registerScheduleHandlers } from "@/modules/schedule";
import { registerTeamHandlers } from "@/modules/team";

/**
 * Adds the handlers of every module to the bus. Call it once per bus. `ai: false` leaves out the answers of AI, for the
 * check of the 50 conversations, which answers with the model under test (PILOT-B3.7).
 */
export function registerHandlers(bus: EventBus, options: { ai?: boolean } = {}): void {
  registerTeamHandlers(bus);
  registerScheduleHandlers(bus);
  registerFinanceHandlers(bus);
  registerQuoteHandlers(bus);
  registerFileHandlers(bus);
  registerConversationHandlers(bus);
  if (options.ai !== false) registerAiHandlers(bus);
  registerKnowledgeHandlers(bus);
  registerImportHandlers(bus);
  registerNotificationHandlers(bus);
  registerMessageHandlers(bus);
}
