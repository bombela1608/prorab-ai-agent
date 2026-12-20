import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import type { WidgetContact, WidgetMessage, WidgetPerson, WidgetProposal } from "./api";
import type { ShownMessage } from "./chat";
import { messageParts } from "./links";
import { dateTime, money, text, type Locale } from "./text";

/** Longest name of a visitor: it becomes the contact name of a lead, CRM_NAME_MAX in src/modules/crm/rules.ts. */
const NAME_MAX = 200;
/** Longest message of a visitor, MESSAGE_MAX in src/modules/conversations/rules.ts. */
const MESSAGE_MAX = 2_000;

// The parts of the chat window (PILOT-F1, docs/ui/components.md). They are written against the React API; the build of
// the widget gives them Preact through preact/compat, and Storybook shows them with React.

const MINUTE_MS = 60_000;
/** How often the minutes left on a booking card are counted again. */
const TICK_MS = 15_000;

/** Marks text and actions made by AI. */
export function AiBadge({ locale }: { locale: Locale }) {
  return (
    <span className="ai-badge" title={text(locale, "aiLabel")}>
      {text(locale, "ai")}
    </span>
  );
}

/** The text of a message: plain text, with only the links that may be clicked. */
function Body({ body, hosts }: { body: string; hosts: string[] }) {
  return (
    <p className="body">
      {messageParts(body, hosts).map((part, index) =>
        part.kind === "link" ? (
          <a key={index} href={part.href} target="_blank" rel="noopener noreferrer">
            {part.text}
          </a>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </p>
  );
}

function Author({ message, locale }: { message: WidgetMessage; locale: Locale }) {
  if (message.author === "ai") return <AiBadge locale={locale} />;
  if (message.author === "visitor") return <span className="author">{text(locale, "you")}</span>;
  if (message.author === "person") return <span className="author">{message.author_name ?? ""}</span>;
  return null;
}

export interface MessageListProps {
  messages: ShownMessage[];
  locale: Locale;
  /** Hosts whose https links may be clicked: ours and below them the company's. */
  hosts: string[];
  /** An answer is being written. */
  writing: boolean;
  renderProposal?: (message: WidgetMessage, proposal: WidgetProposal) => ReactNode;
}

/** Messages with author and state. New messages are read aloud by screen readers. */
export function MessageList({ messages, locale, hosts, writing, renderProposal }: MessageListProps) {
  const shown = messages.filter((message) => message.state !== "writing");
  return (
    <div className="messages" role="log" aria-live="polite" aria-relevant="additions">
      {shown.map((message) => (
        <div key={message.client_id ?? message.id} className={`message from-${message.author}`}>
          <Author message={message} locale={locale} />
          {message.body ? <Body body={message.body} hosts={hosts} /> : null}
          {message.proposal && renderProposal ? renderProposal(message, message.proposal) : null}
          {message.sending ? <span className="state">{text(locale, "sending")}</span> : null}
        </div>
      ))}
      {writing ? (
        <p className="writing" role="status">
          {text(locale, "writing")}
        </p>
      ) : null}
    </div>
  );
}

export interface ComposerProps {
  locale: Locale;
  onSend: (body: string) => void;
  /** The text of a message that could not be sent, shown again with "Try again". */
  failed: { body: string } | null;
  onRetry: () => void;
  /** The visitor changed the text of the failed message. */
  onEdit: () => void;
  offline: boolean;
  /** Text that says when the next message may be sent, above the limit. */
  limitText: string | null;
}

/** The field and the button to send a message. */
export function Composer({ locale, onSend, failed, onRetry, onEdit, offline, limitText }: ComposerProps) {
  const id = useId();
  const [value, setValue] = useState("");
  // A message that could not be sent comes back into the field, once for each failure.
  const [shownFailure, setShownFailure] = useState(failed);
  if (failed !== shownFailure) {
    setShownFailure(failed);
    if (failed) setValue(failed.body);
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (limitText) return;
    // The same text is sent again; a new failure puts it back into the field (#151).
    if (failed && value.trim() === failed.body) {
      onRetry();
      setValue("");
      return;
    }
    const body = value.trim();
    if (!body) return;
    onSend(body);
    setValue("");
  };

  return (
    <form className="composer" onSubmit={submit}>
      {offline ? <p className="note">{text(locale, "offline")}</p> : null}
      {limitText ? <p className="note">{limitText}</p> : null}
      {failed ? (
        <p className="note failed">
          {text(locale, "notSent")}{" "}
          <button
            type="button"
            className="link"
            onClick={() => {
              onRetry();
              setValue("");
            }}
          >
            {text(locale, "tryAgain")}
          </button>
        </p>
      ) : null}
      <label htmlFor={id}>{text(locale, "message")}</label>
      <div className="row">
        <textarea
          id={id}
          rows={2}
          maxLength={MESSAGE_MAX}
          placeholder={text(locale, "placeholder")}
          value={value}
          onInput={(event) => {
            setValue((event.target as HTMLTextAreaElement).value);
            if (failed) onEdit();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) submit(event);
          }}
        />
        <button type="submit" className="primary" disabled={Boolean(limitText)}>
          {text(locale, "send")}
        </button>
      </div>
    </form>
  );
}

function minutesLeft(until: string | undefined, now: number): number | null {
  if (!until) return null;
  return Math.max(0, Math.ceil((Date.parse(until) - now) / MINUTE_MS));
}

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export interface ProposalCardProps {
  proposal: WidgetProposal;
  locale: Locale;
  onConfirm: (contact: WidgetContact) => Promise<void>;
  onOtherTimes: () => void;
}

/** A booking that the visitor confirms with a button: service, time, address, price and the minutes left. */
export function ProposalCard({ proposal, locale, onConfirm, onOtherTimes }: ProposalCardProps) {
  const now = useNow();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const left = minutesLeft(proposal.hold_expires_at, now);
  const when = dateTime(locale, proposal.starts_at, proposal.time_zone);

  if (proposal.state === "booked") {
    return (
      <div className="card booked">
        <strong>{text(locale, "booked", { number: proposal.order_number ?? "" })}</strong>
        <p>{when}</p>
        <p>{text(locale, "afterBooking")}</p>
      </div>
    );
  }

  if (proposal.state === "expired" || left === 0) {
    return (
      <div className="card">
        <p>{text(locale, "expired")}</p>
        <button type="button" className="secondary" onClick={onOtherTimes}>
          {text(locale, "otherTimes")}
        </button>
      </div>
    );
  }

  const book = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setFailed(false);
    try {
      await onConfirm({ ...(proposal.missing.includes("name") ? { name } : {}), ...(proposal.missing.includes("phone") ? { phone } : {}) });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card" onSubmit={book}>
      <strong>{proposal.services.join(", ")}</strong>
      <p>{when}</p>
      {left !== null ? <p className="kept">{text(locale, "keptFor", { minutes: left })}</p> : null}
      {proposal.address ? <p>{proposal.address}</p> : null}
      <p>{text(locale, "from", { price: money(locale, proposal.price) })}</p>
      {proposal.missing.includes("name") ? (
        <label>
          {text(locale, "name")}
          <input required autoComplete="name" maxLength={NAME_MAX} value={name} onInput={(event) => setName((event.target as HTMLInputElement).value)} />
        </label>
      ) : null}
      {proposal.missing.includes("phone") ? (
        <label>
          {text(locale, "phone")}
          <input required type="tel" autoComplete="tel" value={phone} onInput={(event) => setPhone((event.target as HTMLInputElement).value)} />
        </label>
      ) : null}
      {proposal.missing.includes("phone") ? <p className="small">{text(locale, "sms")}</p> : null}
      {failed ? <p className="note failed">{text(locale, "bookingFailed")}</p> : null}
      <div className="row">
        <button type="submit" className="primary" disabled={busy}>
          {busy ? text(locale, "booking") : text(locale, "book")}
        </button>
        <button type="button" className="secondary" onClick={onOtherTimes}>
          {text(locale, "otherTimes")}
        </button>
      </div>
    </form>
  );
}

export interface PersonStepProps {
  person: WidgetPerson;
  companyName: string;
  locale: Locale;
  onSave: (contact: WidgetContact) => Promise<void>;
  onSkip: () => void;
}

/** After asking for a person: whether the office is open, and a contact that the visitor can leave or skip. */
export function PersonStep({ person, companyName, locale, onSave, onSkip }: PersonStepProps) {
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  // One save at a time, and a failure says so, as the booking card does (#151).
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const value = contact.trim();
    setBusy(true);
    setFailed(false);
    try {
      await onSave({ name: name.trim() || undefined, ...(value.includes("@") ? { email: value } : { phone: value }) });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="card" onSubmit={save}>
      <p>{text(locale, "personAsked", { company: companyName })}</p>
      <p>
        {person.is_open
          ? text(locale, "officeOpen")
          : text(locale, "officeClosed", { when: person.opens_at ? dateTime(locale, person.opens_at, undefined, { weekday: "long", hour: "numeric", minute: "2-digit" }) : "" })}
      </p>
      <strong>{text(locale, "reachYou")}</strong>
      <label>
        {text(locale, "name")}
        <input autoComplete="name" maxLength={NAME_MAX} value={name} onInput={(event) => setName((event.target as HTMLInputElement).value)} />
      </label>
      <label>
        {text(locale, "phoneOrEmail")}
        <input required value={contact} onInput={(event) => setContact((event.target as HTMLInputElement).value)} />
      </label>
      {failed ? <p className="note failed">{text(locale, "contactFailed")}</p> : null}
      <div className="row">
        <button type="submit" className="primary" disabled={busy}>
          {text(locale, "sendContact")}
        </button>
        <button type="button" className="secondary" onClick={onSkip}>
          {text(locale, "skip")}
        </button>
      </div>
    </form>
  );
}
