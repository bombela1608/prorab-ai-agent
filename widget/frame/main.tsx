import { createRoot } from "react-dom/client";
import { isMessage, SOURCE, type Body, type FrameMessage, type PageMessage } from "../protocol";
import { httpTransport } from "./api";
import { Chat } from "./chat";
import { ChatWindow } from "./chat-window";
import { createMockTransport } from "./mock";
import { localeOf } from "./text";
import "./frame.css";

// The chat page /frame on widget.<platform> (PILOT-F1). The server writes the key, the language, our hosts and the mock
// switch into data attributes of <body>, so the page needs no inline script under its Content-Security-Policy.
// For a key that cannot start a chat it writes `data-unavailable`: the page then only tells the button to go away.

const body = document.body.dataset;
const locale = localeOf(body.locale);
const hosts = (body.hosts ?? "").split(",").filter(Boolean);

function frameStorage(): Storage | null {
  try {
    const storage = window.localStorage;
    storage.getItem("");
    return storage;
  } catch {
    return null;
  }
}

const tell = (message: Body<FrameMessage>) => window.parent.postMessage({ source: SOURCE, ...message }, "*");

/** The website that shows the chat: Chrome and Safari name it in ancestorOrigins, other browsers in the referrer. */
function pageOrigin(): string | null {
  const ancestor = (location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins?.[0];
  if (ancestor) return ancestor;
  try {
    return document.referrer ? new URL(document.referrer).origin : null;
  } catch {
    return null;
  }
}

/** Starts the chat of the key. */
function startChat() {
  const chat = new Chat({ publicKey: body.key ?? "", locale, transport: body.mock === "1" ? createMockTransport() : httpTransport, storage: frameStorage(), pageOrigin: pageOrigin() });

  let lastPhase = chat.current.phase;
  let lastUnread = 0;
  chat.subscribe((state) => {
    if (state.phase !== lastPhase) {
      lastPhase = state.phase;
      if (state.phase === "ready") tell({ type: "ready" });
      if (state.phase === "unavailable") tell({ type: "unavailable" });
    }
    if (state.color) document.documentElement.style.setProperty("--main", state.color);
    if (state.unread !== lastUnread) {
      lastUnread = state.unread;
      tell({ type: "unread", count: state.unread });
    }
  });

  const close = () => {
    chat.setOpen(false);
    tell({ type: "close" });
  };

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || !isMessage<PageMessage>(event.data)) return;
    chat.setOpen(event.data.type === "opened");
    // Focus moves into the chat when it opens (docs/ui/screens.md).
    if (event.data.type === "opened") document.querySelector<HTMLTextAreaElement>("textarea")?.focus();
  });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });

  chat.setOpen(true);
  createRoot(document.getElementById("chat")!).render(<ChatWindow chat={chat} locale={locale} hosts={hosts} onClose={close} />);
  void chat.start().then(() => document.querySelector<HTMLTextAreaElement>("textarea")?.focus());
}

if (body.unavailable === "1") tell({ type: "unavailable" });
else startChat();
