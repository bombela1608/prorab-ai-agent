"use client";

import { Plus } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { Button } from "@/ui/button";
import { t } from "@/ui/messages";

/** Name of the URL parameter of the open time off: an id, or `new`. */
export const ENTRY_PARAM = "entry";

/** Opens the drawer of new time off. The page itself needs shift.manage, so everyone here may add. */
export function AddTimeOffButton() {
  const pathname = usePathname();
  const params = useSearchParams();
  return (
    <Button
      tone="primary"
      icon={<Plus aria-hidden size={16} />}
      onClick={() => {
        const next = new URLSearchParams(params.toString());
        next.set(ENTRY_PARAM, "new");
        // Only the URL changes, without loading the page again. Next keeps useSearchParams in step with it.
        window.history.pushState(null, "", `${pathname}?${next}`);
      }}
    >
      {t("timeOff.add")}
    </Button>
  );
}
