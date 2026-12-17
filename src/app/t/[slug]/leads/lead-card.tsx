"use client";

import * as Menu from "@radix-ui/react-dropdown-menu";
import { MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { Button } from "@/ui/button";
import { formatAge } from "@/ui/format";
import { t } from "@/ui/messages";
import { leadHref, leadName, type LeadCard, type StageChoice } from "./lead-shared";

/** The moves of a card, the same as dragging, for keyboard and phone. */
export interface CardMoves {
  stages: StageChoice[];
  move: (lead: LeadCard, stage: StageChoice) => void;
  lose: (lead: LeadCard) => void;
  disqualify: (lead: LeadCard) => void;
  reopen: (lead: LeadCard) => void;
  /** Why a stage refuses this lead, such as Won, or null. */
  refuse: (lead: LeadCard, stage: StageChoice) => string | null;
}

const ITEM =
  "cursor-pointer rounded-control px-3 py-2 text-base text-text outline-none data-[disabled]:cursor-not-allowed data-[disabled]:text-text-muted data-[highlighted]:bg-surface-muted";

/** A lead on the board: name, need, source and age, and a menu with the moves. */
export function LeadCardView({ lead, slug, moves, now }: { lead: LeadCard; slug: string; moves: CardMoves | null; now: number }) {
  const name = leadName(lead);
  const events = new Set(lead.allowedEvents);
  return (
    <article className="flex flex-col gap-1 rounded-card border border-border bg-surface p-3 shadow-sm">
      <div className="flex items-start justify-between gap-1">
        <Link href={leadHref(slug, lead.id)} className="min-w-0 font-medium break-words text-text underline-offset-2 hover:underline">
          {name}
        </Link>
        {moves && (
          <Menu.Root>
            <Menu.Trigger asChild>
              <Button tone="quiet" className="-mt-1 -mr-2 shrink-0" aria-label={t("leads.cardMenu", { name })} icon={<MoreHorizontal aria-hidden size={16} />} />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content align="end" sideOffset={4} className="z-50 min-w-52 rounded-control border border-border bg-surface p-1 shadow-overlay">
                {moves.stages
                  .filter((stage) => stage.id !== lead.stage.id && stage.leadStatus !== "LOST")
                  .map((stage) => {
                    const reason = moves.refuse(lead, stage);
                    return (
                      <Menu.Item key={stage.id} disabled={Boolean(reason)} title={reason ?? undefined} onSelect={() => moves.move(lead, stage)} className={ITEM}>
                        {t("leads.moveTo", { stage: stage.name })}
                        {reason && <span className="sr-only"> — {reason}</span>}
                      </Menu.Item>
                    );
                  })}
                {events.has("lead_lost") && (
                  <Menu.Item onSelect={() => moves.lose(lead)} className={ITEM}>
                    {t("leads.lose")}
                  </Menu.Item>
                )}
                {events.has("disqualified") && (
                  <Menu.Item onSelect={() => moves.disqualify(lead)} className={ITEM}>
                    {t("leads.disqualify.action")}
                  </Menu.Item>
                )}
                {events.has("reopened") && (
                  <Menu.Item onSelect={() => moves.reopen(lead)} className={ITEM}>
                    {t("leads.reopen")}
                  </Menu.Item>
                )}
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
        )}
      </div>
      {lead.need && <p className="line-clamp-2 text-sm text-text">{lead.need}</p>}
      <p className="text-sm text-text-muted">
        {lead.source.name} ·{" "}
        <time dateTime={lead.createdAt} title={lead.createdAt}>
          {formatAge(lead.createdAt, now)}
        </time>
      </p>
    </article>
  );
}
