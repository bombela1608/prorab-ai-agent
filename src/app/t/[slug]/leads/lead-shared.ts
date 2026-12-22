import type { LeadCardFragment, LeadFilter, LeadInput, LeadStatus } from "@/generated/graphql/staff";
import { t } from "@/ui/messages";
import { formatPhone } from "@/ui/format";
import { addDays, isCalendarDate, zonedToUtc } from "@/platform/time/zones";

export type LeadCard = LeadCardFragment;

export interface StageChoice {
  id: string;
  name: string;
  leadStatus: LeadStatus;
}

/** Every status that the board shows. A disqualified lead keeps its stage but leaves the board. */
export const BOARD_STATUSES: LeadStatus[] = ["NEW", "CONTACTED", "QUALIFIED", "QUOTED", "WON", "LOST"];

/** Columns of finished leads: they show the newest ones, with a link to all. */
export const CLOSED_STATUSES: readonly LeadStatus[] = ["WON", "LOST"];

/** The query parameters of the leads page. */
export const VIEW_PARAM = "view";
export const LIST_VIEW = "list";
export const STAGE_PARAM = "stage";
export const SOURCE_PARAM = "source";
export const SEARCH_PARAM = "search";

export const leadsHref = (slug: string) => `/t/${encodeURIComponent(slug)}/leads`;
export const leadHref = (slug: string, id: string) => `${leadsHref(slug)}/${encodeURIComponent(id)}`;
export const stageListHref = (slug: string, stageId: string) => `${leadsHref(slug)}?${VIEW_PARAM}=${LIST_VIEW}&${STAGE_PARAM}=${encodeURIComponent(stageId)}`;

// The list of the dashboard's Conversion (PILOT-F7.D16): the leads created on these days, of every status and pipeline,
// as the dashboard counts them; or only those with a sent quote, or only the won ones.
export const FROM_PARAM = "from";
export const TO_PARAM = "to";
export const STEP_PARAM = "step";
export type FunnelStep = "created" | "quoted" | "won";
export const isFunnelStep = (value: unknown): value is FunnelStep => value === "created" || value === "quoted" || value === "won";
/**
 * The leads of the dashboard's Follow up (PILOT-F7.D18, #562): open leads without activity for FOLLOW_UP_DAYS, the
 * oldest activity first.
 */
export const STALE_PARAM = "stale";
export const staleHref = (slug: string) => `${leadsHref(slug)}?${VIEW_PARAM}=${LIST_VIEW}&${STALE_PARAM}=1`;
export const funnelHref = (slug: string, days: { from: string; to: string }, step: FunnelStep) =>
  `${leadsHref(slug)}?${VIEW_PARAM}=${LIST_VIEW}&${FROM_PARAM}=${days.from}&${TO_PARAM}=${days.to}&${STEP_PARAM}=${step}`;

/**
 * The step of the funnel the address names, with its days and their instants in the company's zone; null if it names
 * none, wrong days, or Quote sent for a person who may not read quotes.
 */
export function funnelOf(query: Record<string, string | string[] | undefined>, zone: string, canQuotes: boolean) {
  const [from, to, step] = [query[FROM_PARAM], query[TO_PARAM], query[STEP_PARAM]];
  if (typeof from !== "string" || typeof to !== "string" || !isCalendarDate(from) || !isCalendarDate(to) || from > to || !isFunnelStep(step)) return null;
  if (step === "quoted" && !canQuotes) return null;
  const start = zonedToUtc(from, "00:00", zone);
  const end = zonedToUtc(addDays(to, 1), "00:00", zone);
  if (!start || !end) return null;
  return { step, from, to, period: { from: start.toISOString(), to: end.toISOString() } };
}

/** The filter of a step of the funnel: no pipeline and no status but its own, so the list counts as the dashboard. */
export function funnelFilter(step: FunnelStep, period: { from: string; to: string }): LeadFilter {
  return { pipelineId: null, status: step === "won" ? ["WON"] : null, period, quoted: step === "quoted" ? true : null };
}

/** The name a person sees for a lead: the contact name, else the phone or email. */
export function leadName(lead: Pick<LeadCard, "contactName" | "contactPhone" | "contactEmail">): string {
  return lead.contactName ?? (lead.contactPhone && formatPhone(lead.contactPhone)) ?? lead.contactEmail ?? t("leads.noName");
}

/** What qualifying needs and the lead lacks: a need, and a phone or an email. Null if nothing is missing. */
export function qualifyMissing(lead: Pick<LeadCard, "need" | "contactPhone" | "contactEmail">): "need_missing" | "contact_missing" | null {
  if (!lead.need?.trim()) return "need_missing";
  if (!lead.contactPhone && !lead.contactEmail) return "contact_missing";
  return null;
}

/** The input of leadSave that keeps everything of the lead, with the given changes. */
export function leadInput(lead: LeadCard, changes: Partial<LeadInput> = {}): LeadInput {
  return {
    sourceId: lead.source.id,
    contactName: lead.contactName,
    contactPhone: lead.contactPhone,
    contactEmail: lead.contactEmail,
    need: lead.need,
    estimatedValue: lead.estimatedValue
      ? {
          amount: lead.estimatedValue.amount,
          currency: lead.estimatedValue.currency,
        }
      : null,
    ...changes,
  };
}
