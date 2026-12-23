"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { useClient } from "urql";
import { LeadColumnDocument, LeadMoveDocument, LeadReopenDocument, type LeadColumnQuery, type LeadFilter } from "@/generated/graphql/staff";
import { Board, type BoardColumn } from "@/ui/board";
import { Button } from "@/ui/button";
import { goToSignIn, newKey, useRunChange } from "@/ui/data/client";
import { describeFailure, type Outcome } from "@/ui/data/outcome";
import { useCan, useReadOnly } from "@/ui/data/shell";
import { t } from "@/ui/messages";
import { useToast } from "@/ui/toast";
import { LeadCardView, type CardMoves } from "./lead-card";
import { DisqualifyDialog, LoseDialog, QualifyDialog } from "./lead-dialogs";
import type { SourceChoice } from "./lead-form";
import { TOUR_TARGET } from "@/app/demo/tour-targets";
import { NewLeadDrawer, type LeadFill } from "./new-lead-drawer";
import { CLOSED_STATUSES, leadName, qualifyMissing, stageListHref, type LeadCard, type StageChoice } from "./lead-shared";

export type ColumnPage = LeadColumnQuery["leads"];

interface ColumnState {
  nodes: LeadCard[];
  hasNextPage: boolean;
  endCursor: string | null;
  totalCount: number;
}

type Dialog = { kind: "lose"; lead: LeadCard } | { kind: "disqualify"; lead: LeadCard } | { kind: "qualify"; lead: LeadCard; stage: StageChoice } | null;

const isClosed = (stage: StageChoice) => CLOSED_STATUSES.includes(stage.leadStatus);

/** Puts a lead in the order of its column: oldest first in open stages, newest first in Won and Lost. */
function place(nodes: LeadCard[], lead: LeadCard, newestFirst: boolean): LeadCard[] {
  const rest = nodes.filter((node) => node.id !== lead.id);
  const index = rest.findIndex((node) => (newestFirst ? node.createdAt < lead.createdAt : node.createdAt > lead.createdAt));
  return index === -1 ? [...rest, lead] : [...rest.slice(0, index), lead, ...rest.slice(index)];
}

const fromPage = (page: ColumnPage): ColumnState => ({
  nodes: [...page.nodes],
  hasNextPage: page.pageInfo.hasNextPage,
  endCursor: page.pageInfo.endCursor,
  totalCount: page.totalCount ?? page.nodes.length,
});

/**
 * The board of leads: a column per stage. A move shows at once and goes back with the reason if it is refused.
 * Lost asks for a reason; Qualified without a need or a contact asks for them first; Won comes only from an order.
 */
export function LeadsBoard({
  slug,
  stages,
  initial,
  filter,
  now,
  creating,
  fill,
  onCreated,
  onCreateClose,
  sources,
  currency,
}: {
  slug: string;
  stages: StageChoice[];
  initial: Record<string, ColumnPage>;
  /** The filters of the page, for loading more of a column. */
  filter: LeadFilter;
  /** The time of the page, so ages read the same on server and browser. */
  now: number;
  /** True while the form of a new lead is open. A new lead appears in its stage. */
  creating: boolean;
  fill?: LeadFill;
  onCreated: () => void;
  onCreateClose: () => void;
  sources: SourceChoice[];
  currency: string;
}) {
  const client = useClient();
  const run = useRunChange();
  const toast = useToast();
  const readOnly = useReadOnly();
  const canManage = useCan("lead.manage") && !readOnly;
  const [columns, setColumns] = useState<Record<string, ColumnState>>(() => Object.fromEntries(stages.map((stage) => [stage.id, fromPage(initial[stage.id])])));
  const [dialog, setDialog] = useState<Dialog>(null);
  const [loading, setLoading] = useState<string | null>(null);

  const stageOf = useCallback((id: string) => stages.find((stage) => stage.id === id)!, [stages]);

  /** Shows a lead in the column of its stage, and nowhere else. A disqualified lead leaves the board. */
  const show = useCallback(
    (lead: LeadCard) =>
      setColumns((current) => {
        const next: Record<string, ColumnState> = {};
        for (const [id, column] of Object.entries(current)) {
          const had = column.nodes.some((node) => node.id === lead.id);
          const belongs = id === lead.stage.id && lead.status !== "DISQUALIFIED";
          const nodes = belongs ? place(column.nodes, lead, isClosed(stageOf(id))) : column.nodes.filter((node) => node.id !== lead.id);
          next[id] = {
            ...column,
            nodes,
            totalCount: column.totalCount + (belongs && !had ? 1 : 0) - (!belongs && had ? 1 : 0),
          };
        }
        return next;
      }),
    [stageOf],
  );

  /** Tells why a change failed. A newer version of the lead, or one refused by its workflow, is shown again. */
  const refused = useCallback(
    (outcome: Exclude<Outcome<unknown>, { kind: "ok" }>, before: LeadCard) => {
      const failure = describeFailure(outcome);
      if (failure.kind === "signIn") return goToSignIn();
      const current = outcome.kind === "refused" && outcome.current ? (outcome.current as LeadCard) : before;
      show(current);
      const name = leadName(before);
      if (failure.kind === "conflict")
        toast({
          tone: "warning",
          message: t("leads.changedMeanwhile", { name }),
        });
      else
        toast({
          tone: "danger",
          message: t("leads.moveRefused", {
            name,
            reason: failure.kind === "message" ? failure.text : t("errors.unknown"),
          }),
        });
    },
    [show, toast],
  );

  const refuse = useCallback((lead: LeadCard, stage: StageChoice): string | null => {
    if (stage.leadStatus === "WON") return t("leads.wonByOrder");
    if (stage.leadStatus === "LOST" && !lead.allowedEvents.includes("lead_lost")) return t("leads.cannotLose");
    return null;
  }, []);

  const move = useCallback(
    async (lead: LeadCard, stage: StageChoice) => {
      if (refuse(lead, stage)) return;
      if (stage.leadStatus === "LOST") return setDialog({ kind: "lose", lead });
      if (stage.leadStatus === "QUALIFIED" && lead.status !== "QUALIFIED" && qualifyMissing(lead)) return setDialog({ kind: "qualify", lead, stage });
      // The move shows at once; a refusal puts the card back.
      show({ ...lead, stage: { id: stage.id } });
      const outcome = await run(LeadMoveDocument, { id: lead.id, stageId: stage.id, version: lead.version }, "leadMove", newKey());
      if (outcome.kind === "ok") return show(outcome.value as LeadCard);
      const reason = outcome.kind === "refused" ? outcome.errors[0]?.reason : null;
      if (reason === "need_missing" || reason === "contact_missing") {
        show(lead);
        return setDialog({ kind: "qualify", lead, stage });
      }
      refused(outcome, lead);
    },
    [refuse, run, show, refused],
  );

  const reopen = useCallback(
    async (lead: LeadCard) => {
      const outcome = await run(LeadReopenDocument, { id: lead.id, version: lead.version }, "leadReopen", newKey());
      if (outcome.kind === "ok") {
        show(outcome.value as LeadCard);
        toast({
          tone: "success",
          message: t("leads.reopened", { name: leadName(lead) }),
        });
      } else refused(outcome, lead);
    },
    [run, show, toast, refused],
  );

  const loadMore = async (stage: StageChoice) => {
    const column = columns[stage.id];
    setLoading(stage.id);
    const result = await client
      .query(
        LeadColumnDocument,
        {
          filter: { ...filter, stageId: stage.id },
          sort: isClosed(stage) ? "NEWEST_FIRST" : "OLDEST_FIRST",
          after: column.endCursor,
        },
        { requestPolicy: "network-only" },
      )
      .toPromise();
    setLoading(null);
    if (!result.data) return toast({ tone: "danger", message: t("errors.internal") });
    const page = result.data.leads;
    setColumns((current) => {
      const known = current[stage.id];
      const nodes = [...known.nodes, ...page.nodes.filter((node) => !known.nodes.some((row) => row.id === node.id))];
      return {
        ...current,
        [stage.id]: {
          ...known,
          nodes,
          hasNextPage: page.pageInfo.hasNextPage,
          endCursor: page.pageInfo.endCursor,
        },
      };
    });
  };

  const moves: CardMoves | null = canManage
    ? {
        stages,
        move: (lead, stage) => void move(lead, stage),
        lose: (lead) => setDialog({ kind: "lose", lead }),
        disqualify: (lead) => setDialog({ kind: "disqualify", lead }),
        reopen: (lead) => void reopen(lead),
        refuse,
      }
    : null;

  const boardColumns: BoardColumn<LeadCard>[] = stages.map((stage) => {
    const column = columns[stage.id];
    return {
      id: stage.id,
      title: stage.name,
      count: column.totalCount,
      items: column.nodes,
      refuse: (lead) => refuse(lead, stage),
      empty: <p className="text-sm text-text-muted">{t("leads.columnEmpty")}</p>,
      footer: isClosed(stage) ? (
        column.totalCount > column.nodes.length && (
          <Link href={stageListHref(slug, stage.id)} className="text-sm font-medium text-brand underline">
            {t("leads.showAll", {
              count: column.totalCount,
              stage: stage.name,
            })}
          </Link>
        )
      ) : column.hasNextPage ? (
        <Button tone="quiet" pending={loading === stage.id} onClick={() => void loadMore(stage)}>
          {t("common.loadMore")}
        </Button>
      ) : null,
    };
  });

  const close = () => setDialog(null);
  const done = (lead: LeadCard) => {
    setDialog(null);
    show(lead);
  };

  return (
    <>
      <div data-tour={TOUR_TARGET.leadStages}>
        <Board
          label={t("leads.boardLabel")}
          columns={boardColumns}
          itemId={(lead) => lead.id}
          renderItem={(lead) => <LeadCardView lead={lead} slug={slug} moves={moves} now={now} />}
          onMove={canManage ? (lead, columnId) => void move(lead, stageOf(columnId)) : undefined}
        />
      </div>
      {dialog?.kind === "lose" && (
        <LoseDialog
          lead={dialog.lead}
          onClose={close}
          onDone={(lead) => {
            done(lead);
            toast({
              tone: "success",
              message: t("leads.lost", { name: leadName(lead) }),
            });
          }}
        />
      )}
      {dialog?.kind === "disqualify" && (
        <DisqualifyDialog
          lead={dialog.lead}
          onClose={close}
          onDone={(lead) => {
            done(lead);
            toast({
              tone: "success",
              message: t("leads.disqualified", { name: leadName(lead) }),
            });
          }}
        />
      )}
      {creating && (
        <NewLeadDrawer
          sources={sources}
          currency={currency}
          fill={fill}
          onClose={onCreateClose}
          onSaved={(lead) => {
            show(lead);
            onCreated();
            toast({
              tone: "success",
              message: t("leads.added", { name: leadName(lead) }),
            });
          }}
        />
      )}
      {dialog?.kind === "qualify" && <QualifyDialog lead={dialog.lead} stageId={dialog.stage.id} onClose={close} onDone={done} />}
    </>
  );
}
