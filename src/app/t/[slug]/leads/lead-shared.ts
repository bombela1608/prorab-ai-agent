import type { LeadCardFragment, LeadInput, LeadStatus } from "@/generated/graphql/staff";
import { t } from "@/ui/messages";
import { formatPhone } from "@/ui/format";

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
