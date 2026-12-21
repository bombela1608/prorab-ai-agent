"use client";

import type { TypedDocumentNode } from "@graphql-typed-document-node/core";
import { useEffect, useRef } from "react";
import { useClient } from "urql";

// Live updates of a page: a subscription over server-sent events that says what changed. The page then loads it with a
// query. Messages can be lost, so after a lost connection the page loads again. See docs/api/README.md.

/** The attribute of <html> while a page listens to live updates. Tests wait for it: such a page never has a quiet network. */
export const LIVE_ATTRIBUTE = "data-live";

/** The first wait before connecting again, in ms; it doubles up to RECONNECT_MAX_MS. */
export const RECONNECT_FIRST_MS = 1000;
export const RECONNECT_MAX_MS = 30_000;

/**
 * Listens to a subscription while the page is open. `onMessage` hears each message; `onReconnect` hears that the
 * connection was lost and is back, or that the page was hidden or offline, so what was missed must be loaded again.
 * `onLost`, if given, hears that the connection was lost, so a page can say it is not live until `onReconnect`.
 */
export function useLive<Data, Variables extends Record<string, unknown>>(
  operation: TypedDocumentNode<Data, Variables>,
  variables: Variables,
  onMessage: (data: Data) => void,
  onReconnect: () => void,
  onLost?: () => void,
) {
  const client = useClient();
  const handlers = useRef({ onMessage, onReconnect, onLost });
  useEffect(() => {
    handlers.current = { onMessage, onReconnect, onLost };
  }, [onMessage, onReconnect, onLost]);
  const key = JSON.stringify(variables);

  useEffect(() => {
    const vars = JSON.parse(key) as Variables;
    let stop: (() => void) | null = null;
    let timer: number | undefined;
    let wait = RECONNECT_FIRST_MS;
    let lost = false;

    const connect = () => {
      window.clearTimeout(timer);
      stop?.();
      const subscription = client.subscription(operation, vars).subscribe((result) => {
        if (result.error) return reconnectLater();
        wait = RECONNECT_FIRST_MS;
        if (result.data) handlers.current.onMessage(result.data);
      });
      stop = () => subscription.unsubscribe();
      if (lost) {
        lost = false;
        handlers.current.onReconnect();
      }
    };
    const reconnectLater = () => {
      if (!lost) handlers.current.onLost?.();
      lost = true;
      stop?.();
      stop = null;
      window.clearTimeout(timer);
      timer = window.setTimeout(connect, wait);
      wait = Math.min(wait * 2, RECONNECT_MAX_MS);
    };
    // Offline, the stream is closed: what changes meanwhile is loaded when the browser is online again.
    const offline = () => {
      if (!lost) handlers.current.onLost?.();
      lost = true;
      window.clearTimeout(timer);
      stop?.();
      stop = null;
    };
    const back = () => {
      if (lost && document.visibilityState === "visible" && navigator.onLine) connect();
    };

    connect();
    document.documentElement.setAttribute(LIVE_ATTRIBUTE, "");
    window.addEventListener("offline", offline);
    window.addEventListener("online", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.clearTimeout(timer);
      stop?.();
      document.documentElement.removeAttribute(LIVE_ATTRIBUTE);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [client, operation, key]);
}
