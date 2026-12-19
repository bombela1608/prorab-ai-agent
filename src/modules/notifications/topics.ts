// The topics of notices to members, as in the table of PILOT-B10 in docs/milestones/pilot/backend.md. A story that
// tells staff about something adds its topic here and to that table.

/** Who is told of a topic. */
export type Audience =
  /** Every active member with the permission, if the record is in its range. */
  | "permission"
  /** The members the story names, such as the author of a quote, if they still have the permission and range. */
  | "named"
  /** The owners of the company. */
  | "owner";

export interface Topic {
  audience: Audience;
  /**
   * The permission that the members need, whose range the record must be in, and without which the topic is not
   * listed in their choices. Null for the owners.
   */
  permission: string | null;
  /** Another permission for records of one table, such as invoices of message_failed. */
  permissionOf?: Readonly<Record<string, string>>;
  /** Only members whose range of the permission is the whole company. */
  wholeRange?: boolean;
  /** Email is on until the member switches it off. */
  email: boolean;
  /** The email waits this long, so that it goes only if the cause still stands. */
  emailDelayMinutes?: number;
}

/** Minutes that conversation_waiting waits before its email. */
export const WAITING_EMAIL_MINUTES = 5;

export const TOPICS = {
  conversation_waiting: { audience: "permission", permission: "conversation.reply", email: true, emailDelayMinutes: WAITING_EMAIL_MINUTES },
  online_booking: { audience: "permission", permission: "schedule.manage", email: false },
  lead_new: { audience: "permission", permission: "lead.manage", wholeRange: true, email: false },
  approval_needed: { audience: "permission", permission: "quote.approve", email: true },
  quote_answered: { audience: "named", permission: "quote.read", email: true },
  payment_problem: { audience: "permission", permission: "payment.refund", email: true },
  message_failed: { audience: "permission", permission: "schedule.manage", permissionOf: { invoice: "invoice.manage" }, email: false },
  knowledge_failed: { audience: "named", permission: "knowledge.read", email: false },
  chat_spike: { audience: "owner", permission: null, email: true },
  task_assigned: { audience: "named", permission: "task.read", email: true },
} as const satisfies Record<string, Topic>;

export type TopicName = keyof typeof TOPICS;

export const TOPIC_NAMES = Object.keys(TOPICS) as TopicName[];

export const isTopic = (value: string): value is TopicName => Object.hasOwn(TOPICS, value);

/** The permission a member needs for a notice of this topic about a record of this table. */
export function permissionOf(topic: TopicName, subjectType: string | null): string | null {
  const entry: Topic = TOPICS[topic];
  return (subjectType && entry.permissionOf?.[subjectType]) || entry.permission;
}
