"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useClient } from "urql";
import {
  InboxAcceptDocument,
  InboxMessageAddedDocument,
  InboxMessagesDocument,
  InboxNoteDocument,
  InboxResolveDocument,
  InboxReturnToAiDocument,
  InboxSendDocument,
  InboxSpamDocument,
  type InboxConversationQuery,
  type InboxRowFragment,
} from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { ConfirmDialog } from "@/ui/confirm-dialog";
import { goToSignIn, newKey, useRunChange } from "@/ui/data/client";
import { useReadOnlyReason } from "@/ui/data/shell";
import { useLive } from "@/ui/data/live";
import type { Outcome } from "@/ui/data/outcome";
import { t, type MessageKey } from "@/ui/messages";
import { useToast } from "@/ui/toast";
import { keepDraft, readDraft } from "./drafts";
import { Composer, MessageList, NoteField, type InboxMessage } from "./inbox-parts";
import { useLiveRow, useShareRow } from "./inbox-live";
import { conversationActions, INBOX_KEYS, inboxFailure, inboxKeyActs, newerRow, personOf, replyState, returnToAiBlock, type InboxViewName } from "./inbox-shared";
import { TOUR_TARGET } from "@/app/demo/tour-targets";

// One conversation of the inbox (PILOT-F2): its messages live, the reply and the internal note, and its actions.

/** Pixels from the end of the messages within which the list counts as read to the end. */
const AT_END_PX = 48;

type Conversation = NonNullable<InboxConversationQuery["conversation"]>;

export interface ConversationViewProps {
  slug: string;
  view: InboxViewName;
  memberId: string;
  timeZone: string;
  conversation: Conversation;
  /** The newest messages, newest first, as the server sends them. */
  messages: InboxConversationQuery["messages"];
  /** False before PILOT-B3: no AI can take the conversation back. */
  aiAvailable: boolean;
  canReply: boolean;
}

/** Messages in the order of time, each once. */
function merged(current: InboxMessage[], incoming: InboxMessage[]): InboxMessage[] {
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** Drafts change only through this page, so nothing outside needs to tell it. */
const noSubscription = () => () => undefined;

export function ConversationView({ slug, view, memberId, timeZone, conversation, messages: firstPage, aiAvailable, canReply }: ConversationViewProps) {
  const router = useRouter();
  const client = useClient();
  const run = useRunChange();
  // In the demo or a read-only company every change is shown disabled, with the reason (PILOT-F10).
  const readOnly = useReadOnlyReason();
  const toast = useToast();
  const [ownRow, setRow] = useState<InboxRowFragment>(conversation);
  // The list hears live changes and shares them; only a newer version replaces what this page has (#164).
  const row = newerRow(ownRow, useLiveRow(conversation.id));
  const share = useShareRow();
  const [messages, setMessages] = useState<InboxMessage[]>(() => merged([], firstPage.nodes));
  const [older, setOlder] = useState(firstPage.pageInfo);
  const [unseen, setUnseen] = useState(0);
  const [typedReply, setReply] = useState<string | null>(null);
  const [typedNote, setNote] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [askTakeOver, setAskTakeOver] = useState(false);
  const [askSpam, setAskSpam] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  // The messages shown, for the live handler: a message it already has, or one of this member, is not new to them.
  const shownIds = useRef(new Set<string>());
  useEffect(() => {
    shownIds.current = new Set(messages.map((message) => message.id));
  }, [messages]);

  // A newer record from the server, after a navigation or a refresh, replaces what the page had.
  const [shown, setShown] = useState({ conversation, firstPage });
  if (shown.conversation !== conversation || shown.firstPage !== firstPage) {
    const other = shown.conversation.id !== conversation.id;
    setShown({ conversation, firstPage });
    setRow(conversation);
    setMessages((current) => merged(other ? [] : current, firstPage.nodes));
    if (other) {
      setOlder(firstPage.pageInfo);
      setUnseen(0);
      setReply(null);
      setNote(null);
    }
  }

  // The drafts of this device. The server has none, so the first render matches it, and the draft follows at once.
  const storedReply = useSyncExternalStore(noSubscription, () => readDraft(slug, row.id, "reply"), () => "");
  const storedNote = useSyncExternalStore(noSubscription, () => readDraft(slug, row.id, "note"), () => "");
  const reply = typedReply ?? storedReply;
  const note = typedNote ?? storedNote;

  const state = replyState(row, memberId);
  const person = personOf(row, t("inbox.visitor"));
  const blocked = returnToAiBlock(row, aiAvailable);
  // What the member may do now, as the server allows it (#164).
  const actions = conversationActions(row, memberId);

  const scrollToEnd = useCallback(() => {
    const box = scroller.current;
    if (box) box.scrollTop = box.scrollHeight;
    setUnseen(0);
  }, []);
  useEffect(() => {
    if (atEnd.current) scrollToEnd();
  }, [messages.length, scrollToEnd]);

  const failed = useCallback(
    (outcome: Outcome<unknown>) => {
      if (outcome.kind === "ok") return false;
      const failure = inboxFailure(outcome);
      if (failure.kind === "signIn") {
        goToSignIn();
        return true;
      }
      // A colleague took it meanwhile, for example: show who has it now.
      if (failure.reload) router.refresh();
      toast({ tone: "danger", message: failure.text });
      return true;
    },
    [router, toast],
  );

  const take = useCallback(async () => {
    setPending("take");
    const outcome = await run(InboxAcceptDocument, { id: row.id, version: row.version }, "conversationAccept", newKey());
    setPending(null);
    if (failed(outcome)) return null;
    const taken = outcome.kind === "ok" ? (outcome.value as InboxRowFragment) : null;
    if (taken) {
      setRow(taken);
      share(taken);
    }
    return taken;
  }, [run, row, failed, share]);

  const send = useCallback(async () => {
    const body = reply.trim();
    if (!body) return;
    // Waiting for a person: sending takes it first. With AI the person is asked first (PILOT-F2).
    if (state.kind === "ai") return setAskTakeOver(true);
    if (state.kind === "free" && !(await take())) return;
    setPending("send");
    const outcome = await run(InboxSendDocument, { conversationId: row.id, body }, "messageSend", newKey());
    setPending(null);
    if (failed(outcome)) return;
    setMessages((current) => merged(current, [outcome.kind === "ok" ? (outcome.value as InboxMessage) : []].flat()));
    setReply("");
    keepDraft(slug, row.id, "reply", "");
    atEnd.current = true;
  }, [reply, state.kind, take, run, row.id, failed, slug]);

  const takeOverAndSend = useCallback(async () => {
    setAskTakeOver(false);
    const taken = await take();
    if (!taken) return;
    setPending("send");
    const outcome = await run(InboxSendDocument, { conversationId: taken.id, body: reply.trim() }, "messageSend", newKey());
    setPending(null);
    if (failed(outcome)) return;
    setMessages((current) => merged(current, [outcome.kind === "ok" ? (outcome.value as InboxMessage) : []].flat()));
    setReply("");
    keepDraft(slug, taken.id, "reply", "");
  }, [take, run, reply, failed, slug]);

  const addNote = useCallback(async () => {
    const body = note.trim();
    if (!body) return;
    setPending("note");
    const outcome = await run(InboxNoteDocument, { conversationId: row.id, body }, "messageAddInternal", newKey());
    setPending(null);
    if (failed(outcome)) return;
    setMessages((current) => merged(current, [outcome.kind === "ok" ? (outcome.value as InboxMessage) : []].flat()));
    setNote("");
    keepDraft(slug, row.id, "note", "");
  }, [note, run, row.id, failed, slug]);

  const change = useCallback(
    async (key: "resolve" | "ai" | "spam") => {
      setPending(key);
      const variables = { id: row.id, version: row.version };
      const outcome =
        key === "resolve"
          ? await run(InboxResolveDocument, variables, "conversationResolve", newKey())
          : key === "ai"
            ? await run(InboxReturnToAiDocument, variables, "conversationReturnToAi", newKey())
            : await run(InboxSpamDocument, variables, "conversationSpam", newKey());
      setPending(null);
      if (failed(outcome)) return;
      // The answer is the conversation after the change: this page and the list take it, without loading again (#109).
      if (outcome.kind === "ok") {
        setRow(outcome.value as InboxRowFragment);
        share(outcome.value as InboxRowFragment);
      }
      toast({ tone: "success", message: t("inbox.saved") });
    },
    [run, row, failed, toast, share],
  );
  const resolve = useCallback(() => change("resolve"), [change]);

  // New messages appear live. If the person has scrolled up, a button counts them instead of moving the list.
  const messageVariables = useMemo(() => ({ conversationId: row.id }), [row.id]);
  const reload = useCallback(async () => {
    const result = await client.query(InboxMessagesDocument, { id: row.id }, { requestPolicy: "network-only" }).toPromise();
    if (result.data) setMessages((current) => merged(current, result.data!.messages.nodes));
  }, [client, row.id]);
  useLive(
    InboxMessageAddedDocument,
    messageVariables,
    useCallback(
      (data) => {
        const added = data.messageAdded;
        const unseenByMe = !shownIds.current.has(added.id) && added.author.id !== memberId;
        setMessages((current) => merged(current, [added]));
        if (unseenByMe && !atEnd.current) setUnseen((count) => count + 1);
      },
      [memberId],
    ),
    reload,
  );

  const loadOlder = useCallback(async () => {
    if (!older.hasNextPage) return;
    const result = await client.query(InboxMessagesDocument, { id: row.id, after: older.endCursor }, { requestPolicy: "network-only" }).toPromise();
    if (!result.data) return;
    atEnd.current = false;
    setMessages((current) => merged(current, result.data!.messages.nodes));
    setOlder(result.data.messages.pageInfo);
  }, [client, row.id, older]);

  // T takes the conversation and R resolves it, when no field has the focus.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!inboxKeyActs(event) || pending || readOnly) return;
      const key = event.key.toLowerCase();
      if (key === INBOX_KEYS.take && canReply && actions.take) {
        event.preventDefault();
        void take();
      }
      if (key === INBOX_KEYS.resolve && canReply && actions.resolve) {
        event.preventDefault();
        void resolve();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canReply, actions.take, actions.resolve, pending, take, resolve, readOnly]);

  const finished = row.status === "RESOLVED" || row.status === "CLOSED";

  return (
    <section aria-labelledby="conversation-title" data-tour={TOUR_TARGET.conversation} className="flex min-h-0 flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="conversation-title" className="text-xl font-semibold">
            {person}
          </h2>
          <p className="text-text-muted">
            {t(`inbox.channel.${row.channel.kind}` as MessageKey)} · {t(`inbox.status.${row.status}` as MessageKey, { name: row.assignee?.name ?? "" })}
          </p>
        </div>
        {canReply && !finished && (
          <div className="flex flex-wrap gap-2">
            {actions.take && (state.kind === "free" || state.kind === "ai") && (
              <Button tone="primary" onClick={() => void take()} pending={pending === "take"} disabledReason={readOnly ?? undefined}>
                {t("inbox.take")}
              </Button>
            )}
            {actions.returnToAi && (
              <Button
                onClick={() => void change("ai")}
                pending={pending === "ai"}
                disabledReason={readOnly ?? (blocked === "channel" ? t("inbox.returnToAiChannel") : blocked === "off" ? t("inbox.returnToAiOff") : undefined)}
              >
                {t("inbox.returnToAi")}
              </Button>
            )}
            {actions.resolve && (
              <Button onClick={() => void resolve()} pending={pending === "resolve"} disabledReason={readOnly ?? undefined}>
                {t("inbox.resolve")}
              </Button>
            )}
            {actions.spam && (
              <Button tone="danger" onClick={() => setAskSpam(true)} pending={pending === "spam"} disabledReason={readOnly ?? undefined}>
                {t("inbox.spam")}
              </Button>
            )}
          </div>
        )}
      </header>

      <div ref={scroller} onScroll={(event) => {
        const box = event.currentTarget;
        atEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < AT_END_PX;
        if (atEnd.current) setUnseen(0);
      }} className="relative max-h-[60vh] min-h-48 overflow-y-auto rounded-card border border-border bg-page p-3">
        {older.hasNextPage && (
          <div className="mb-3 text-center">
            <Button onClick={() => void loadOlder()}>{t("inbox.loadOlder")}</Button>
          </div>
        )}
        <MessageList messages={messages} memberId={memberId} person={person} timeZone={timeZone} />
      </div>
      {unseen > 0 && (
        <div className="-mt-2 text-center">
          <Button tone="primary" onClick={scrollToEnd}>
            {t("inbox.newMessages", { count: unseen })}
          </Button>
        </div>
      )}

      <Composer
        state={state}
        value={reply}
        onChange={(value) => {
          setReply(value);
          keepDraft(slug, row.id, "reply", value);
        }}
        onSend={() => void send()}
        onTake={() => void take()}
        pending={pending === "send" || pending === "take"}
        canReply={canReply}
      />
      {canReply && !finished && (
        <NoteField
          value={note}
          onChange={(value) => {
            setNote(value);
            keepDraft(slug, row.id, "note", value);
          }}
          onAdd={() => void addNote()}
          pending={pending === "note"}
        />
      )}
      <p className="text-sm text-text-muted">{t("inbox.shortcuts")}</p>

      <ConfirmDialog
        open={askTakeOver}
        onOpenChange={setAskTakeOver}
        title={t("inbox.takeFromAiTitle")}
        consequence={t("inbox.takeFromAiBody")}
        confirmLabel={t("inbox.takeFromAiConfirm")}
        onConfirm={() => void takeOverAndSend()}
      />
      <ConfirmDialog
        open={askSpam}
        onOpenChange={setAskSpam}
        title={t("inbox.spamTitle")}
        consequence={t("inbox.spamBody")}
        confirmLabel={t("inbox.spamConfirm")}
        destructive
        onConfirm={() => {
          setAskSpam(false);
          void change("spam");
        }}
      />
      <span hidden data-view={view} />
    </section>
  );
}
