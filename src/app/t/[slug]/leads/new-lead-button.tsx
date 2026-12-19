"use client";

import { Plus } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { Button } from "@/ui/button";
import { useCan } from "@/ui/data/shell";
import { t } from "@/ui/messages";

/** Name of the URL parameter that opens the form of a new lead. */
export const NEW_LEAD_PARAM = "new";
/**
 * URL parameters that fill the form of a new lead, such as from a conversation of the inbox (PILOT-F2). Each starts
 * with "fill", so no filter of the leads page, such as `source`, ever reads one.
 */
export const NEW_LEAD_FILL = { name: "fillName", phone: "fillPhone", email: "fillEmail", need: "fillNeed", sourceKind: "fillSource", customerId: "fillCustomer", conversationId: "fillConversation" } as const;

/** Opens the form of a new lead. Hidden without lead.manage. */
export function NewLeadButton() {
  const can = useCan("lead.manage");
  const pathname = usePathname();
  const params = useSearchParams();
  if (!can) return null;
  return (
    <Button
      tone="primary"
      icon={<Plus aria-hidden size={16} />}
      onClick={() => {
        const next = new URLSearchParams(params.toString());
        next.set(NEW_LEAD_PARAM, "1");
        // Only the URL changes, without loading the page again.
        window.history.pushState(null, "", `${pathname}?${next}`);
      }}
    >
      {t("leads.newLead")}
    </Button>
  );
}
