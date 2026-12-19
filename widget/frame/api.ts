// The REST paths of the chat under /widget (docs/api/openapi.yaml, PILOT-B1), as the chat in the frame calls them.
// The frame is on widget.<platform>, so the paths are on its own origin.

export interface Money {
  amount: string;
  currency: string;
}

export interface WidgetProposal {
  id: string;
  action: "book" | "move" | "cancel";
  state: "open" | "booked" | "expired";
  services: string[];
  starts_at: string;
  time_zone?: string;
  address?: string;
  price: Money;
  hold_expires_at?: string;
  order_number?: string;
  missing: ("name" | "phone")[];
}

export interface WidgetMessage {
  id: string;
  client_id?: string;
  author: "visitor" | "ai" | "person" | "system";
  author_name?: string;
  body: string;
  state: "writing" | "done" | "dropped";
  proposal?: WidgetProposal;
  created_at: string;
}

export interface WidgetSession {
  session_token: string;
  conversation_id?: string;
  company_name: string;
  greeting: string;
  color?: string;
  ai_answers: boolean;
  only_person?: boolean;
}

export interface WidgetPerson {
  is_open: boolean;
  opens_at?: string;
  contact_needed: boolean;
}

export interface WidgetContact {
  name?: string;
  phone?: string;
  email?: string;
}

export interface MessagePage {
  data: WidgetMessage[];
  next_cursor?: string;
  has_more: boolean;
}

/** A refusal of the server, with the fields of its problem answer. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly reason: string | null,
    /** Seconds until a new try, from `Retry-After`. */
    readonly retryAfter: number | null,
    readonly challenge: { challenge: string; bits: number } | null,
  ) {
    super(`${status} ${code}${reason ? ` ${reason}` : ""}`);
    this.name = "ApiError";
  }
}

/** Thrown when the network failed, so the chat can try again. */
export class OfflineError extends Error {
  constructor(options?: { cause?: unknown }) {
    super("The chat cannot reach the server.", options);
    this.name = "OfflineError";
  }
}

export interface StartInput {
  public_key: string;
  /** The website that shows the chat, so the company sees where its widget was last loaded. */
  page_origin?: string | null;
  resume_token?: string;
  locale: "en" | "es";
  proof?: { challenge: string; nonce: string };
}

/** What the chat needs from the server. The frame uses HTTP; Storybook and `npm run dev` use the mock. */
export interface Transport {
  start(input: StartInput): Promise<WidgetSession>;
  messages(token: string, cursor?: string): Promise<MessagePage>;
  send(token: string, input: { client_id: string; body: string }): Promise<WidgetMessage>;
  person(token: string): Promise<WidgetPerson>;
  contact(token: string, input: WidgetContact): Promise<WidgetPerson>;
  confirm(token: string, proposalId: string, input: WidgetContact): Promise<WidgetMessage>;
  /** Calls `onMessage` with the id of each new or changed message until the signal ends. Returns when the stream ends. */
  stream(token: string, onMessage: (id: string) => void, signal: AbortSignal): Promise<void>;
}

async function call<T>(path: string, init: RequestInit & { token?: string }): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (init.body) headers["content-type"] = "application/json";
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  let answer: Response;
  try {
    answer = await fetch(path, { ...init, headers });
  } catch (error) {
    throw new OfflineError({ cause: error });
  }
  if (answer.ok) return (await answer.json()) as T;
  const problem = (await answer.json().catch(() => ({}))) as { code?: string; reason?: string; challenge?: { challenge: string; bits: number } };
  const retry = Number(answer.headers.get("retry-after"));
  throw new ApiError(answer.status, problem.code ?? "INTERNAL", problem.reason ?? null, Number.isFinite(retry) && retry > 0 ? retry : null, problem.challenge ?? null);
}

const post = (body: unknown, token?: string) => ({ method: "POST", body: JSON.stringify(body), token });

/** Reads server-sent events from the body: each `event: message` names one message. */
async function readEvents(body: ReadableStream<Uint8Array>, onMessage: (id: string) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    let end = buffer.indexOf("\n\n");
    while (end >= 0) {
      const event = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const data = event.split("\n").find((line) => line.startsWith("data: "));
      if (event.includes("event: message") && data) {
        const { id } = JSON.parse(data.slice("data: ".length)) as { id: string };
        onMessage(id);
      }
      end = buffer.indexOf("\n\n");
    }
  }
}

/** The transport of the frame: the REST paths of the same origin. */
export const httpTransport: Transport = {
  start: (input) => call("/widget/sessions", post(input)),
  messages: (token, cursor) => call(`/widget/messages${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, { token }),
  send: (token, input) => call("/widget/messages", post(input, token)),
  person: (token) => call("/widget/person", post({}, token)),
  contact: (token, input) => call("/widget/contact", post(input, token)),
  confirm: (token, id, input) => call(`/widget/proposals/${encodeURIComponent(id)}/confirm`, post(input, token)),
  async stream(token, onMessage, signal) {
    // EventSource cannot send the token, so the stream is read with fetch (PILOT-F1, decided).
    let answer: Response;
    try {
      answer = await fetch("/widget/stream", { headers: { authorization: `Bearer ${token}`, accept: "text/event-stream" }, signal });
    } catch (error) {
      if (signal.aborted) return;
      throw new OfflineError({ cause: error });
    }
    if (!answer.ok || !answer.body) throw new ApiError(answer.status, "INTERNAL", null, null, null);
    try {
      await readEvents(answer.body, onMessage);
    } catch (error) {
      if (!signal.aborted) throw new OfflineError({ cause: error });
    }
  },
};
