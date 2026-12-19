import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";
import { Composer, MessageList, NoteField, type InboxMessage } from "./inbox-parts";
import type { ReplyState } from "./inbox-shared";

// The parts of a conversation of the inbox (PILOT-F2) in their states, checked with axe by `npm run test:stories`.

const ME = "member-me";
const at = (minute: number) => `2026-12-18T10:${String(minute).padStart(2, "0")}:00.000Z`;
const message = (id: string, minute: number, author: InboxMessage["author"], body: string, extra: Partial<InboxMessage> = {}): InboxMessage => ({
  id,
  createdAt: at(minute),
  author,
  body,
  kind: "TEXT",
  channel: "WEB",
  isInternal: false,
  delivery: "DELIVERED",
  deliveryError: null,
  ...extra,
});

const conversation: InboxMessage[] = [
  message("1", 1, { type: "VISITOR", id: null, name: "Visitor" }, "Can I move my visit to Friday?"),
  message("2", 2, { type: "AI", id: null, name: "AI" }, "I can offer Friday 9:00 or 14:00. Which one?"),
  message("3", 3, { type: "VISITOR", id: null, name: "Visitor" }, "I want to talk to a person"),
  message("4", 4, { type: "MEMBER", id: "sam", name: "Sam Ortiz" }, "Dina can come at 16:00.", { isInternal: true, delivery: "SENT" }),
  message("5", 5, { type: "MEMBER", id: ME, name: "Dana Brooks" }, "Hi Maria, Friday 14:00 works.", { delivery: "SENT" }),
  message("6", 6, { type: "MEMBER", id: ME, name: "Dana Brooks" }, "Here is your invoice.", { channel: "EMAIL", delivery: "FAILED", deliveryError: "The mailbox is full." }),
];

const meta: Meta = { title: "Inbox" };
export default meta;

export const Messages: StoryObj = {
  render: () => <MessageList messages={conversation} memberId={ME} person="Maria Perez" timeZone="America/Los_Angeles" />,
};

function ComposerWith({ state }: { state: ReplyState }) {
  const [value, setValue] = useState("");
  return <Composer state={state} value={value} onChange={setValue} onSend={() => setValue("")} onTake={() => undefined} pending={false} canReply />;
}

export const ReplyOpen: StoryObj = { render: () => <ComposerWith state={{ kind: "mine" }} /> };

export const ReplyWithColleague: StoryObj = { render: () => <ComposerWith state={{ kind: "colleague", name: "Sam" }} /> };

export const InternalNote: StoryObj = {
  render: function Note() {
    const [value, setValue] = useState("Call her back after 16:00");
    return <NoteField value={value} onChange={setValue} onAdd={() => setValue("")} pending={false} />;
  },
};
