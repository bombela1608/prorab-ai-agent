"use client";

import * as Menu from "@radix-ui/react-dropdown-menu";
import { MoreHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "./button";
import { t } from "./messages";

export interface MoreAction {
  label: string;
  onSelect: () => void;
  /** Allowed, but not in this state: shown disabled with the reason. */
  disabledReason?: string;
}

export interface PageHeaderProps {
  title: ReactNode;
  /** A StatusBadge of the record. */
  status?: ReactNode;
  /** At most one main action, such as "Add employee". */
  actions?: ReactNode;
  /** Less frequent actions, in a menu. */
  more?: MoreAction[];
  description?: ReactNode;
}

/** Title, status, main action and more actions of a page. See docs/ui/components.md#pageheader. */
export function PageHeader({ title, status, actions, more, description }: PageHeaderProps) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-heading text-text">{title}</h1>
          {status}
        </div>
        {description && <p className="text-base text-text-muted">{description}</p>}
      </div>
      {(actions || (more && more.length > 0)) && (
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          {more && more.length > 0 && (
            <Menu.Root>
              <Menu.Trigger asChild>
                <Button aria-label={t("common.moreActions")} icon={<MoreHorizontal aria-hidden size={16} />} />
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Content align="end" sideOffset={4} className="z-50 min-w-48 rounded-control border border-border bg-surface p-1 shadow-overlay">
                  {more.map((item) => (
                    <Menu.Item
                      key={item.label}
                      disabled={Boolean(item.disabledReason)}
                      onSelect={item.onSelect}
                      title={item.disabledReason}
                      className="cursor-pointer rounded-control px-3 py-2 text-base text-text outline-none data-[disabled]:cursor-not-allowed data-[disabled]:text-text-muted data-[highlighted]:bg-surface-muted"
                    >
                      {item.label}
                      {item.disabledReason && <span className="sr-only"> — {item.disabledReason}</span>}
                    </Menu.Item>
                  ))}
                </Menu.Content>
              </Menu.Portal>
            </Menu.Root>
          )}
        </div>
      )}
    </div>
  );
}
