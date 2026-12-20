import { FRAME_PARAMS, isMessage, SOURCE, type Body, type FrameMessage, type PageMessage } from "./protocol";
import { localeOf } from "./frame/text";
import en from "./messages/en.json";
import es from "./messages/es.json";

// The script /widget.js on the page of the company (PILOT-F1). It adds only the button; the chat runs in a frame from
// our address, which loads with the first click. It sets styles through the CSS object model and keeps them in a shadow
// root, so the page cannot change them and a strict Content-Security-Policy of the page does not block them.
// The server adds the configuration and calls start() only for a key whose chat can start.

export interface LoaderConfig {
  /** The address of the frame, such as https://widget.prorabagent.com/frame. */
  frameUrl: string;
  key: string;
  color: string;
}

/** Below this width the open chat fills the screen, and the back button closes it. */
const PHONE_QUERY = "(max-width: 480px)";
const Z_TOP = "2147483000";
const BUTTON_SIZE = "56px";

function style(element: HTMLElement, values: Record<string, string>) {
  for (const [name, value] of Object.entries(values)) element.style.setProperty(name, value);
}

export function start(config: LoaderConfig) {
  if (document.readyState !== "complete") {
    // The button comes after the page, so it never slows it.
    window.addEventListener("load", () => start(config), { once: true });
    return;
  }
  const language = (document.documentElement.lang || navigator.language || "en").toLowerCase();
  const locale = localeOf(language);
  const texts = locale === "es" ? es : en;

  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  style(host, { position: "fixed", right: "16px", bottom: "16px", "z-index": Z_TOP });

  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-label", texts.open);
  button.setAttribute("aria-expanded", "false");
  style(button, {
    width: BUTTON_SIZE,
    height: BUTTON_SIZE,
    "border-radius": "50%",
    border: "0",
    background: config.color,
    color: "#fff",
    cursor: "pointer",
    "box-shadow": "0 2px 8px rgba(0,0,0,.25)",
    font: "600 24px/1 system-ui, sans-serif",
  });
  button.textContent = "💬";

  const badge = document.createElement("span");
  style(badge, {
    position: "absolute",
    top: "-4px",
    right: "-4px",
    "min-width": "20px",
    padding: "2px 6px",
    "border-radius": "10px",
    background: "#b42318",
    color: "#fff",
    font: "700 12px/16px system-ui, sans-serif",
    "text-align": "center",
    display: "none",
  });
  root.append(button, badge);

  let frame: HTMLIFrameElement | null = null;
  let open = false;
  const phone = window.matchMedia(PHONE_QUERY);

  const tell = (message: Body<PageMessage>) => frame?.contentWindow?.postMessage({ source: SOURCE, ...message }, new URL(config.frameUrl).origin);

  const place = () => {
    if (!frame) return;
    const full = phone.matches;
    style(frame, {
      position: "fixed",
      border: "0",
      "z-index": Z_TOP,
      background: "#fff",
      display: open ? "block" : "none",
      ...(full
        ? { inset: "0", width: "100%", height: "100%", "border-radius": "0" }
        : { right: "16px", bottom: "84px", width: "380px", height: "min(600px, calc(100vh - 100px))", "border-radius": "12px", "box-shadow": "0 8px 24px rgba(0,0,0,.25)" }),
    });
  };

  const setOpen = (value: boolean, fromHistory = false) => {
    if (open === value) return;
    open = value;
    button.setAttribute("aria-expanded", String(open));
    place();
    if (open && phone.matches && !fromHistory) history.pushState({ prorabChat: true }, "");
    if (!open && phone.matches && !fromHistory && history.state?.prorabChat) history.back();
    tell({ type: open ? "opened" : "closed" });
    if (open) frame?.focus();
    else button.focus();
  };

  button.addEventListener("click", () => {
    if (!frame) {
      // The page in the frame loads with the first click, not before.
      const url = new URL(config.frameUrl);
      url.searchParams.set(FRAME_PARAMS.key, config.key);
      url.searchParams.set(FRAME_PARAMS.locale, locale);
      frame = document.createElement("iframe");
      frame.src = url.toString();
      frame.title = texts.open;
      frame.setAttribute("allow", "");
      root.append(frame);
    }
    setOpen(!open);
  });

  window.addEventListener("message", (event) => {
    if (!frame || event.source !== frame.contentWindow || !isMessage<FrameMessage>(event.data)) return;
    const message = event.data;
    if (message.type === "unavailable") host.remove();
    if (message.type === "close") setOpen(false);
    if (message.type === "unread") {
      badge.textContent = String(message.count);
      badge.setAttribute("aria-label", texts.unread.replace("{count}", String(message.count)));
      style(badge, { display: message.count > 0 ? "block" : "none" });
    }
  });
  window.addEventListener("popstate", () => setOpen(false, true));
  phone.addEventListener("change", place);

  document.body.append(host);
}
