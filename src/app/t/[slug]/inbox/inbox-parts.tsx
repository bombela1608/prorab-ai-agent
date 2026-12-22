"use client";

import { Lock, StickyNote } from "lucide-react";
import { useId, type KeyboardEvent } from "react";
import type { InboxMessageFragment } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { useReadOnlyReason } from "@/ui/data/shell";
import { cn } from "@/ui/cn";
import { formatMoment } from "@/ui/format";
import { t, type MessageKey } from "@/ui/messages";
import { enterAction } from "./composer-keys";
import type { ReplyState } from "./inbox-shared";

// The parts of a conversation in the inbox (PILOT-F2): MessageList, the reply Composer and the internal note.
// See docs/ui/components.md#messagelist and #composer.

export type InboxMessage = InboxMessageFragment;

/** True on a phone: no fine pointer. Only the button sends there. */
function touchScreen(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
}

function Delivery({ message }: { message: InboxMessage }) {
  if (message.isInternal || message.author.type === "VISITOR" || message.author.type === "CUSTOMER") return null;
  const text = t(`inbox.delivery.${message.delivery}` as MessageKey, { reason: message.deliveryError ?? "" });
  return <span className={cn(message.delivery === "FAILED" && "font-medium text-danger")}>{text}</span>;
}

/** Who wrote a message: AI with its badge, a member by name or "You", the visitor or customer by name. */
function Author({ message, memberId, person }: { message: InboxMessage; memberId: string; person: string }) {
  if (message.author.type === "AI") {
    return (
      <span className="inline-flex items-center gap-2">
        <span className="rounded bg-brand px-1.5 text-xs font-bold text-on-brand" title={t("inbox.aiBadgeLabel")}>
          {t("inbox.aiBadge")}
        </span>
        <span className="sr-only">{t("inbox.aiBadgeLabel")}</span>
      </span>
    );
  }
  if (message.author.type === "MEMBER") return <span className="font-semibold">{message.author.id === memberId ? t("inbox.you") : message.author.name}</span>;
  return <span className="font-semibold">{person}</span>;
}

export interface MessageListProps {
  messages: InboxMessage[];
  memberId: string;
  /** The name of the visitor or customer. */
  person: string;
  timeZone: string;
}

/** Messages oldest first, with author, way, time and delivery. An internal note has its own color and label. */
export function MessageList({ messages, memberId, person, timeZone }: MessageListProps) {
  return (
    <ol className="space-y-3" aria-label={t("inbox.title")}>
      {messages
        .filter((message) => message.delivery !== "DROPPED")
        .map((message) => {
          const outgoing = message.author.type === "MEMBER" || message.author.type === "AI";
          return (
            <li
              key={message.id}
              className={cn(
                "max-w-[85%] rounded-card border p-3",
                message.isInternal ? "ml-auto border-warning bg-warning-soft" : outgoing ? "ml-auto border-border bg-brand-soft" : "border-border bg-surface",
              )}
            >
              <p className="flex flex-wrap items-center gap-2 text-sm text-text-muted">
                {message.isInternal && (
                  <span className="inline-flex items-center gap-1 font-semibold text-text">
                    <StickyNote aria-hidden size={14} />
                    {t("inbox.internal")}
                  </span>
                )}
                <Author message={message} memberId={memberId} person={person} />
                <span>·</span>
                <span>{t(`inbox.channel.${message.channel}` as MessageKey)}</span>
                <span>·</span>
                <time dateTime={message.createdAt}>{formatMoment(message.createdAt, timeZone)}</time>
              </p>
              {message.delivery === "WRITING" ? (
                <p className="mt-1 italic text-text-muted">{t("inbox.delivery.WRITING")}</p>
              ) : (
                <p className="mt-1 whitespace-pre-wrap break-words">{message.body}</p>
              )}
              <p className="mt-1 text-sm text-text-muted">
                <Delivery message={message} />
              </p>
            </li>
          );
        })}
    </ol>
  );
}

export interface ComposerProps {
  state: ReplyState;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  /** Takes the conversation: from the queue, or from a colleague. */
  onTake: () => void;
  pending: boolean;
  canReply: boolean;
}

/**
 * The reply to the customer. Enter sends and Shift with Enter adds a line; on a phone only the button sends. With a
 * colleague the field is closed and offers to take over. Resolved conversations have no field.
 */
export function Composer({ state, value, onChange, onSend, onTake, pending, canReply }: ComposerProps) {
  const id = useId();
  // In the demo or a read-only company the reply can be typed, but not sent (PILOT-F10).
  const readOnly = useReadOnlyReason();
  if (!canReply || state.kind === "closed") return null;
  if (state.kind === "colleague") {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-card border border-border bg-surface-muted p-3">
        <Lock aria-hidden size={16} />
        <p className="flex-1">{t("inbox.takenBy", { name: state.name })}</p>
        <Button onClick={onTake} pending={pending} disabledReason={readOnly ?? undefined}>
          {t("inbox.takeOver", { name: state.name })}
        </Button>
      </div>
    );
  }
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (enterAction({ field: "reply", key: event.key, shiftKey: event.shiftKey, composing: event.nativeEvent.isComposing, touch: touchScreen() }) !== "send") return;
    event.preventDefault();
    if (value.trim() && !pending && !readOnly) onSend();
  };
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (value.trim() && !pending && !readOnly) onSend();
      }}
    >
      <label htmlFor={id} className="block font-medium">
        {t("inbox.reply")}
      </label>
      <textarea
        id={id}
        rows={3}
        value={value}
        placeholder={t("inbox.replyPlaceholder")}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={keyDown}
        className="w-full rounded-control border border-border-input bg-surface p-3"
      />
      <div className="flex justify-end">
        <Button type="submit" tone="primary" pending={pending} disabledReason={readOnly ?? (value.trim() ? undefined : t("inbox.replyPlaceholder"))}>
          {t("inbox.send")}
        </Button>
      </div>
    </form>
  );
}

export interface NoteFieldProps {
  value: string;
  onChange: (value: string) => void;
  onAdd: () => void;
  pending: boolean;
}

/** The internal note: another color, and Enter only adds a line, so it cannot reach the customer by a key. */
export function NoteField({ value, onChange, onAdd, pending }: NoteFieldProps) {
  const id = useId();
  const readOnly = useReadOnlyReason();
  return (
    <div className="space-y-2 rounded-card border border-warning bg-warning-soft p-3">
      <label htmlFor={id} className="flex items-center gap-2 font-medium">
        <StickyNote aria-hidden size={16} />
        {t("inbox.note")}
      </label>
      <textarea
        id={id}
        rows={2}
        value={value}
        placeholder={t("inbox.notePlaceholder")}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-control border border-border-input bg-surface p-3"
      />
      <div className="flex justify-end">
        <Button onClick={() => value.trim() && !pending && !readOnly && onAdd()} pending={pending} disabledReason={readOnly ?? (value.trim() ? undefined : t("inbox.notePlaceholder"))}>
          {t("inbox.addNote")}
        </Button>
      </div>
    </div>
  );
}
