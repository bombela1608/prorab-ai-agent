"use client";

import { Plus } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { Button } from "@/ui/button";
import { useCan } from "@/ui/data/shell";
import { t } from "@/ui/messages";

/** Name of the URL parameter of the open employee: an id, or `new`. */
export const EMPLOYEE_PARAM = "employee";

/** Opens the drawer of a new employee. Hidden without employee.manage. */
export function AddEmployeeButton() {
  const can = useCan("employee.manage");
  const pathname = usePathname();
  const params = useSearchParams();
  if (!can) return null;
  return (
    <Button
      tone="primary"
      icon={<Plus aria-hidden size={16} />}
      onClick={() => {
        const next = new URLSearchParams(params.toString());
        next.set(EMPLOYEE_PARAM, "new");
        // Only the URL changes, without loading the page again. Next keeps useSearchParams in step with it.
        window.history.pushState(null, "", `${pathname}?${next}`);
      }}
    >
      {t("employees.add")}
    </Button>
  );
}
