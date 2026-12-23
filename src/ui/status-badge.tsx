import { cn } from "./cn";
import { hasMessage, t } from "./messages";

export type BadgeTone = "neutral" | "info" | "success" | "warning" | "danger";

const TONES: Record<BadgeTone, string> = {
  neutral: "bg-surface-muted text-text-muted",
  info: "bg-info-soft text-info",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
};

/** One tone per state and meaning. Each workflow adds its states here. */
const STATE_TONES: Record<string, Record<string, BadgeTone>> = {
  membership: { NONE: "neutral", INVITED: "info", ACTIVE: "success", REMOVED: "neutral", SUSPENDED: "warning" },
  lead: { NEW: "info", CONTACTED: "info", QUALIFIED: "warning", QUOTED: "warning", WON: "success", LOST: "neutral", DISQUALIFIED: "neutral" },
  salesOrder: { REQUESTED: "warning", CONFIRMED: "info", CANCELLED: "neutral", IN_PROGRESS: "info", ON_HOLD: "warning", COMPLETED: "success", CLOSED: "success" },
  quote: { DRAFT: "neutral", PENDING_APPROVAL: "warning", SENT: "info", ACCEPTED: "success", DECLINED: "danger", EXPIRED: "neutral", SUPERSEDED: "neutral", WITHDRAWN: "neutral" },
  /** Whether an open invoice is past its due date, as the dashboard shows it. */
  due: { OVERDUE: "danger" },
  /** Whether the customer opened a sent quote, and whether it ends soon, as the dashboard shows it. */
  quoteSeen: { OPENED: "info", NOT_OPENED: "neutral" },
  quoteValidity: { ENDS_SOON: "warning" },
  /** Where an employee is today, as the dashboard's Team today shows it (PILOT-F7.D22). */
  teamToday: { WORKING: "success", AWAY: "warning", OFF: "neutral" },
  invoice: { DRAFT: "neutral", OPEN: "info", PARTIALLY_PAID: "warning", PAID: "success", VOID: "neutral", UNCOLLECTIBLE: "danger" },
  customer: { PERSON: "neutral", COMPANY: "neutral" },
  // The states that the knowledge page shows, not the statuses of the API: uploaded and processing are both "reading".
  knowledgeVersion: { reading: "info", ready: "success", review: "warning", failed: "danger", withdrawn: "neutral", none: "neutral" },
  payment: { PENDING: "warning", SUCCEEDED: "success", FAILED: "danger", REFUNDED: "neutral", PARTIALLY_REFUNDED: "warning", CANCELLED: "neutral", AUTHORIZED: "info", DISPUTED: "danger" },
  appointment: {
    HELD: "neutral",
    SCHEDULED: "info",
    CANCELLED: "neutral",
    EN_ROUTE: "info",
    ARRIVED: "info",
    IN_PROGRESS: "warning",
    NO_SHOW: "danger",
    COMPLETED: "success",
    INCOMPLETE: "danger",
  },
};

export interface StatusBadgeProps {
  /** Workflow of docs/state-machines.md, such as `membership`. */
  machine: string;
  state: string;
  /** Text in place of the name of the state, such as the role of an active member. */
  label?: string;
  className?: string;
}

/** A state in the words of the company. The color never carries the meaning alone. See docs/ui/components.md#statusbadge. */
export function StatusBadge({ machine, state, label, className }: StatusBadgeProps) {
  const key = `status.${machine}.${state}`;
  const tone = STATE_TONES[machine]?.[state] ?? "neutral";
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-pill px-2.5 py-0.5 text-sm font-semibold whitespace-nowrap before:size-1.5 before:shrink-0 before:rounded-full before:bg-current before:content-['']", TONES[tone], className)}>
      {label ?? (hasMessage(key) ? t(key) : state)}
    </span>
  );
}
