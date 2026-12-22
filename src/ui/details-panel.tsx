import type { ReactNode } from "react";
import { t } from "./messages";

/**
 * The column of facts beside the main part of a record page, such as an order or a customer. It is a complementary
 * landmark with a name, so a screen reader tells it apart from other landmarks (#473). See
 * docs/ui/components.md#detailspanel.
 */
export function DetailsPanel({ children }: { children: ReactNode }) {
  return (
    <aside aria-label={t("common.details")} className="flex min-w-0 flex-col gap-6">
      {children}
    </aside>
  );
}
