"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useCan, useShell } from "@/ui/data/shell";
import { t } from "@/ui/messages";
import { newOrderHref } from "./order-paths";

/** Opens the page of a new order. Hidden without order.manage. */
export function NewOrderButton() {
  const can = useCan("order.manage");
  const shell = useShell();
  const href = can ? newOrderHref(shell.slug) : null;
  if (!href) return null;
  return (
    <Link href={href} className="inline-flex min-h-control-touch lg:min-h-control items-center gap-2 rounded-pill bg-brand px-4 font-semibold text-on-brand">
      <Plus aria-hidden size={16} />
      {t("newOrder.title")}
    </Link>
  );
}
