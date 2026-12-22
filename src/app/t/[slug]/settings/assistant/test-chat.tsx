"use client";

import { RotateCcw, Send, UserRound } from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";
import { Button } from "@/ui/button";
import { cn } from "@/ui/cn";
import { t } from "@/ui/messages";
import { enterAction } from "../../inbox/composer-keys";
import { asksText, cardLines, tryMessagesOf, type TryAnswer, type TryEntry, type TryProposal, type TrySend } from "./test-chat-parts";

// The test chat of /settings/assistant (PILOT-F3.6, #410): the owner writes as a customer and AI answers with the
// settings of the form. The card shows what the customer would see, with "Test" in place of the button.

function touchScreen(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
}

function Card({ proposal, timeZone }: { proposal: TryProposal; timeZone: string }) {
  const titleId = useId();
  const asks = asksText(proposal.missing);
  return (
    <section aria-labelledby={titleId} className="mt-2 rounded-card border border-border bg-surface p-3">
      <h3 id={titleId} className="font-semibold">
        {t("assistant.try.card")}
      </h3>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {cardLines(proposal, timeZone).map((line) => (
          <div key={line.label} className="contents">
            <dt className="text-text-muted">{line.label}</dt>
            <dd className="break-words">{line.value}</dd>
          </div>
        ))}
      </dl>
      {asks && <p className="mt-2 text-sm text-text-muted">{asks}</p>}
      <p className="mt-3 flex flex-wrap items-center gap-2">
        <span className="rounded-full border border-border bg-surface-muted px-2 py-0.5 text-sm font-semibold">{t("assistant.try.test")}</span>
        <span className="text-sm text-text-muted">{t("assistant.try.testHint")}</span>
      </p>
    </section>
  );
}

function Answer({ answer, timeZone }: { answer: TryAnswer; timeZone: string }) {
  return (
    <>
      <p className="mt-1 whitespace-pre-wrap break-words">{answer.body}</p>
      {answer.proposal && <Card proposal={answer.proposal} timeZone={timeZone} />}
      {answer.handoffReason && <p className="mt-2 text-sm font-medium">{t("assistant.try.handoff")}</p>}
      {answer.citations.length > 0 && (
        <p className="mt-2 text-sm text-text-muted">
          {t("assistant.try.sources")} {[...new Set(answer.citations.map((citation) => citation.documentTitle))].join(", ")}
        </p>
      )}
    </>
  );
}

function Entry({ entry, timeZone }: { entry: TryEntry; timeZone: string }) {
  return (
    <li className={cn("max-w-[85%] rounded-card border p-3", entry.fromCustomer ? "border-border bg-surface" : "ml-auto border-border bg-brand-soft")}>
      <p className="flex items-center gap-2 text-sm text-text-muted">
        {entry.fromCustomer ? (
          <>
            <UserRound aria-hidden size={14} />
            <span className="font-semibold">{t("assistant.try.customer")}</span>
          </>
        ) : (
          <>
            <span aria-hidden className="rounded bg-brand px-1.5 text-xs font-bold text-on-brand">
              {t("inbox.aiBadge")}
            </span>
            <span className="sr-only">{t("inbox.aiBadgeLabel")}</span>
          </>
        )}
      </p>
      {entry.answer ? <Answer answer={entry.answer} timeZone={timeZone} /> : <p className="mt-1 whitespace-pre-wrap break-words">{entry.body}</p>}
    </li>
  );
}

export interface TestChatProps {
  send: TrySend;
  /** The time zone of the company, for the time on the card. */
  timeZone: string;
}

/** The chat, the field for the question and "Start over". Nothing of it is saved. */
export function TestChat({ send, timeZone }: TestChatProps) {
  const ids = { title: useId(), field: useId() };
  const [entries, setEntries] = useState<TryEntry[]>([]);
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  const ask = async () => {
    const body = question.trim();
    if (!body || pending) return;
    const asked: TryEntry = { id: crypto.randomUUID(), fromCustomer: true, body, answer: null };
    const messages = tryMessagesOf(entries, body);
    setEntries((current) => [...current, asked]);
    setQuestion("");
    setFailed(false);
    setPending(true);
    try {
      const result = await send(messages);
      if (result.ok) setEntries((current) => [...current, { id: crypto.randomUUID(), fromCustomer: false, body: result.answer.body, answer: result.answer }]);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  };
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (enterAction({ field: "reply", key: event.key, shiftKey: event.shiftKey, composing: event.nativeEvent.isComposing, touch: touchScreen() }) !== "send") return;
    event.preventDefault();
    void ask();
  };

  return (
    <section aria-labelledby={ids.title} className="rounded-card border border-border bg-surface p-4 sm:p-6">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id={ids.title} className="text-lg font-semibold text-text">
          {t("assistant.try.title")}
        </h2>
        {entries.length > 0 && (
          <Button
            tone="quiet"
            icon={<RotateCcw aria-hidden size={16} />}
            onClick={() => {
              setEntries([]);
              setFailed(false);
            }}
            disabled={pending}
          >
            {t("assistant.try.startOver")}
          </Button>
        )}
      </div>
      <p className="mb-4 text-text-muted">{t("assistant.try.text")}</p>
      {entries.length === 0 ? (
        <p className="mb-4 text-sm text-text-muted">{t("assistant.try.empty")}</p>
      ) : (
        <ol aria-label={t("assistant.try.list")} className="mb-4 space-y-3">
          {entries.map((entry) => (
            <Entry key={entry.id} entry={entry} timeZone={timeZone} />
          ))}
        </ol>
      )}
      <div role="status" className="mb-2 text-sm">
        {pending && <p className="italic text-text-muted">{t("assistant.try.writing")}</p>}
        {failed && <p className="text-danger">{t("assistant.try.failed")}</p>}
      </div>
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          void ask();
        }}
      >
        <label htmlFor={ids.field} className="block font-medium">
          {t("assistant.try.question")}
        </label>
        <textarea
          id={ids.field}
          rows={2}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={keyDown}
          className="w-full rounded-control border border-border-input bg-surface p-3"
        />
        <div className="flex justify-end">
          <Button type="submit" tone="primary" icon={<Send aria-hidden size={16} />} pending={pending} disabledReason={question.trim() ? undefined : t("assistant.try.question")}>
            {t("assistant.try.send")}
          </Button>
        </div>
      </form>
    </section>
  );
}
