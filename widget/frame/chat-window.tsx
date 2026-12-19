import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Chat } from "./chat";
import { Composer, MessageList, PersonStep, ProposalCard } from "./components";
import { dateTime, text, type Locale } from "./text";

// The whole chat in the frame (PILOT-F1, wireframes docs/wireframes/widget.svg, widget-person.svg, ai-booking.svg).

export interface ChatWindowProps {
  chat: Chat;
  locale: Locale;
  hosts: string[];
  /** Closes the chat: the button on the page of the company stays. */
  onClose: () => void;
}

export function ChatWindow({ chat, locale, hosts, onClose }: ChatWindowProps) {
  const state = useSyncExternalStore(
    (listener) => chat.subscribe(listener),
    () => chat.current,
  );
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [state.messages.length, state.answerPending]);

  if (state.phase !== "ready") return null;

  const limitText = chat.limited() && state.limitUntil ? text(locale, "limit", { time: dateTime(locale, new Date(state.limitUntil).toISOString(), undefined, { hour: "numeric", minute: "2-digit" }) }) : null;

  return (
    <section className="chat" aria-label={text(locale, "open")}>
      <header>
        <h1>{state.companyName}</h1>
        <button type="button" className="icon" aria-label={text(locale, "close")} onClick={onClose}>
          ×
        </button>
        <p className="notice">{state.aiAnswers ? text(locale, "aiNotice") : text(locale, "personNotice", { company: state.companyName })}</p>
      </header>

      <div className="scroll">
        {state.greeting ? <p className="greeting">{state.greeting}</p> : null}
        <MessageList
          messages={state.messages}
          locale={locale}
          hosts={hosts}
          writing={state.answerPending}
          renderProposal={(_message, proposal) => (
            <ProposalCard proposal={proposal} locale={locale} onConfirm={(contact) => chat.confirm(proposal.id, contact)} onOtherTimes={() => void chat.send(text(locale, "otherTimes"))} />
          )}
        />
        {state.person?.kind === "asked" ? (
          <PersonStep person={state.person.person} companyName={state.companyName} locale={locale} onSave={(contact) => chat.saveContact(contact)} onSkip={() => chat.skipContact()} />
        ) : null}
        <div ref={end} />
      </div>

      <footer>
        {state.onlyPerson ? (
          <p className="note">{text(locale, "onlyPerson")}</p>
        ) : (
          <Composer
            locale={locale}
            onSend={(body) => void chat.send(body)}
            failed={state.failed}
            onRetry={() => void chat.retry()}
            onEdit={() => chat.forgetFailed()}
            offline={state.offline}
            limitText={limitText}
          />
        )}
        <button type="button" className="secondary person" onClick={() => void chat.askPerson().catch(() => undefined)}>
          {text(locale, "talkToPerson")}
        </button>
      </footer>
    </section>
  );
}
