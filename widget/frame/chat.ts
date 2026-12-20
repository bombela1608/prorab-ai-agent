import { ApiError, OfflineError, type Transport, type WidgetContact, type WidgetMessage, type WidgetPerson } from "./api";
import { solveProof } from "./proof";

// The state of the chat in the frame and every call it makes (PILOT-F1). It knows no UI: the components read the state
// and call the methods. Tests drive it with a transport of their own.

/** A message on the screen: one of the server, or one of the visitor that is still on its way. */
export interface ShownMessage extends WidgetMessage {
  /** True until the server has stored it. */
  sending?: boolean;
}

export type PersonStep = { kind: "asked"; person: WidgetPerson } | { kind: "done" } | null;

export interface ChatState {
  /** `unavailable`: the chat cannot start, so the button stays hidden. */
  phase: "starting" | "ready" | "unavailable";
  companyName: string;
  greeting: string;
  color: string | null;
  aiAnswers: boolean;
  /** Above the hourly limits of the company the chat offers only the button for a person. */
  onlyPerson: boolean;
  messages: ShownMessage[];
  /** The text of a message that could not be sent. It stays in the field with "Try again". */
  failed: { clientId: string; body: string } | null;
  /** Time in ms when the next message may be sent, after the limit of messages. */
  limitUntil: number | null;
  /** True while the server cannot be reached. */
  offline: boolean;
  /** A visitor message waits for its answer: the chat shows that an answer is being written. */
  answerPending: boolean;
  person: PersonStep;
  open: boolean;
  /** Messages for the visitor that came while the chat was closed. */
  unread: number;
}

export interface ChatOptions {
  publicKey: string;
  locale: "en" | "es";
  transport: Transport;
  /** The storage of the frame, or null if the browser refuses it. Then the conversation lasts until the page is left. */
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  now?: () => number;
  /** The website that shows the chat, if the frame knows it. */
  pageOrigin?: string | null;
  /** Waits before the session or the stream is tried again. */
  wait?: (ms: number) => Promise<void>;
}

/** How long the chat waits before it connects the stream again: 1, 2, 4 … up to 30 seconds. */
const RECONNECT_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000];
/**
 * How long the chat waits before it opens the session again after a lost connection, a limit or a fault of the server:
 * 5 s, 15 s, then every minute. Only a widget that does not exist or is switched off hides the button.
 */
export const START_RETRY_MS = [5_000, 15_000, 60_000];
const TOKEN_PREFIX = "prorab-chat:";

const SECOND_MS = 1_000;
/** The wait above a limit when the server names none: the shortest window of the limits, a minute. */
const LIMIT_WAIT_S = 60;
/** A failure that may pass: no connection, a limit, or a fault of the server. */
const passing = (error: unknown) => error instanceof OfflineError || (error instanceof ApiError && (error.status === 429 || error.status >= 500));

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const newClientId = () => crypto.randomUUID();
const forVisitor = (message: WidgetMessage) => message.author !== "visitor" && message.state !== "dropped";

export class Chat {
  private state: ChatState = {
    phase: "starting",
    companyName: "",
    greeting: "",
    color: null,
    aiAnswers: true,
    onlyPerson: false,
    messages: [],
    failed: null,
    limitUntil: null,
    offline: false,
    answerPending: false,
    person: null,
    open: false,
    unread: 0,
  };
  private token: string | null = null;
  /** The load of missed messages that runs, and whether events came during it. */
  private loading: Promise<void> | null = null;
  private loadAgain = false;
  private listeners = new Set<(state: ChatState) => void>();
  private stop = new AbortController();
  private readonly now: () => number;
  private readonly wait: (ms: number) => Promise<void>;

  constructor(private readonly options: ChatOptions) {
    this.now = options.now ?? Date.now;
    this.wait = options.wait ?? sleep;
  }

  get current(): ChatState {
    return this.state;
  }

  subscribe(listener: (state: ChatState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(change: Partial<ChatState>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener(this.state);
  }

  private get tokenKey() {
    return `${TOKEN_PREFIX}${this.options.publicKey}`;
  }

  private stored(): string | null {
    try {
      return this.options.storage?.getItem(this.tokenKey) ?? null;
    } catch {
      return null;
    }
  }

  private keep(token: string | null) {
    try {
      if (token) this.options.storage?.setItem(this.tokenKey, token);
      else this.options.storage?.removeItem(this.tokenKey);
    } catch {
      // The browser refuses storage: the conversation lasts until the page is left.
    }
  }

  /** Starts or resumes the session, loads the conversation and listens for new messages. */
  async start(): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await this.openSession(this.stored());
        break;
      } catch (error) {
        if (!passing(error)) {
          this.set({ phase: "unavailable" });
          return;
        }
        const retryAfter = error instanceof ApiError ? error.retryAfter : null;
        await this.wait(retryAfter ? retryAfter * SECOND_MS : START_RETRY_MS[Math.min(attempt, START_RETRY_MS.length - 1)]);
      }
    }
    await this.loadLatest();
    void this.listen();
  }

  private async openSession(resumeToken: string | null): Promise<void> {
    const input = {
      public_key: this.options.publicKey,
      locale: this.options.locale,
      ...(this.options.pageOrigin ? { page_origin: this.options.pageOrigin } : {}),
      ...(resumeToken ? { resume_token: resumeToken } : {}),
    };
    let session;
    try {
      session = await this.options.transport.start(input);
    } catch (error) {
      // Many new sessions at once ask for a proof of work. The chat solves it without asking the visitor.
      if (!(error instanceof ApiError) || error.reason !== "proof_needed" || !error.challenge) throw error;
      const nonce = await solveProof(error.challenge.challenge, error.challenge.bits);
      session = await this.options.transport.start({ ...input, proof: { challenge: error.challenge.challenge, nonce } });
    }
    this.token = session.session_token;
    this.keep(session.session_token);
    this.set({
      phase: "ready",
      companyName: session.company_name,
      greeting: session.greeting,
      color: session.color ?? null,
      aiAnswers: session.ai_answers,
      onlyPerson: session.only_person ?? false,
    });
  }

  /** Runs a call with the token. An expired token starts a new session once. */
  private async authorized<T>(run: (token: string) => Promise<T>): Promise<T> {
    try {
      return await run(this.token!);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
      this.keep(null);
      await this.openSession(null);
      return run(this.token!);
    }
  }

  /** Adds or replaces messages by id. A visitor message replaces its local copy by `client_id`. */
  private merge(incoming: WidgetMessage[]) {
    let messages = [...this.state.messages];
    let unread = this.state.unread;
    let answered = false;
    for (const message of incoming) {
      const index = messages.findIndex((shown) => shown.id === message.id || (message.client_id && shown.client_id === message.client_id));
      const isNew = index < 0;
      if (message.state === "dropped") {
        if (!isNew) messages.splice(index, 1);
        continue;
      }
      // An answer counts on the closed button once it is done, also when it was first being written (#151).
      const doneNow = message.state === "done" && (isNew || messages[index].state !== "done");
      if (isNew) messages.push(message);
      else messages[index] = message;
      if (forVisitor(message)) {
        answered = true;
        if (doneNow && !this.state.open) unread += 1;
      }
    }
    messages = messages.sort((a, b) => a.created_at.localeCompare(b.created_at));
    const writing = messages.some((message) => message.state === "writing");
    this.set({ messages, unread, answerPending: writing || (this.state.answerPending && !answered) });
  }

  /**
   * The message after which the chat loads what it missed: the last stored one, or the one before the first answer
   * that is still being written, so that the answer is loaded again when it changes (#151).
   */
  private lastId(): string | undefined {
    const stored = this.state.messages.filter((message) => !message.sending);
    const writing = stored.findIndex((message) => message.state === "writing");
    return (writing < 0 ? stored.at(-1) : stored[writing - 1])?.id;
  }

  private async loadLatest() {
    try {
      const page = await this.authorized((token) => this.options.transport.messages(token));
      this.merge(page.data);
      this.set({ offline: false });
    } catch (error) {
      if (error instanceof OfflineError) this.set({ offline: true });
    }
  }

  /**
   * Loads every message after the last one the chat has, also those missed while the connection was lost. A burst of
   * stream events runs one load at a time: events during a load run one more load after it (#151).
   */
  loadMissed(): Promise<void> {
    if (this.loading) {
      this.loadAgain = true;
      return this.loading;
    }
    this.loading = (async () => {
      try {
        do {
          this.loadAgain = false;
          await this.loadOnce();
        } while (this.loadAgain);
      } finally {
        this.loading = null;
      }
    })();
    return this.loading;
  }

  private async loadOnce(): Promise<void> {
    const after = this.lastId();
    if (!after) return this.loadLatest();
    let cursor: string | undefined = after;
    while (cursor) {
      const page = await this.authorized((token) => this.options.transport.messages(token, cursor));
      this.merge(page.data);
      cursor = page.has_more ? page.next_cursor : undefined;
    }
    this.set({ offline: false });
  }

  private async listen() {
    let attempt = 0;
    while (!this.stop.signal.aborted) {
      try {
        await this.options.transport.stream(this.token!, () => void this.loadMissed().catch(() => undefined), this.stop.signal);
        attempt = 0;
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          this.keep(null);
          await this.openSession(null).catch(() => undefined);
        } else {
          this.set({ offline: true });
        }
      }
      if (this.stop.signal.aborted) return;
      await this.wait(RECONNECT_MS[Math.min(attempt, RECONNECT_MS.length - 1)]);
      attempt += 1;
      // After a lost connection the chat loads what it missed.
      await this.loadMissed().catch(() => undefined);
    }
  }

  /** True while the limit of messages forbids a new one. */
  limited(): boolean {
    return this.state.limitUntil !== null && this.state.limitUntil > this.now();
  }

  /** Shows the message at once, then stores it. A failure keeps the text in the field. */
  async send(body: string, clientId: string = newClientId()): Promise<void> {
    const text = body.trim();
    if (!text || this.limited()) return;
    const local: ShownMessage = { id: clientId, client_id: clientId, author: "visitor", body: text, state: "done", created_at: new Date(this.now()).toISOString(), sending: true };
    // Without AI a person answers, maybe hours later, so the chat does not say that an answer is being written (#151).
    this.set({ messages: [...this.state.messages, local], failed: null, answerPending: this.state.aiAnswers, limitUntil: null });
    try {
      const stored = await this.authorized((token) => this.options.transport.send(token, { client_id: clientId, body: text }));
      this.merge([stored]);
      this.set({ offline: false });
    } catch (error) {
      const messages = this.state.messages.filter((message) => message.id !== clientId);
      const change: Partial<ChatState> = { messages, failed: { clientId, body: text }, answerPending: false };
      let limitMs: number | null = null;
      if (error instanceof ApiError && error.status === 429) {
        limitMs = (error.retryAfter ?? LIMIT_WAIT_S) * SECOND_MS;
        change.limitUntil = this.now() + limitMs;
        if (error.reason === "person_only") change.onlyPerson = true;
      }
      if (error instanceof OfflineError) change.offline = true;
      this.set(change);
      // The window shows the limit from the state, so the end of the limit must change the state too.
      if (limitMs !== null) {
        const until = change.limitUntil;
        void this.wait(limitMs).then(() => {
          if (this.state.limitUntil === until) this.set({ limitUntil: null });
        });
      }
    }
  }

  /** Sends the failed message again with the same `client_id`, so the server stores it once. */
  retry(): Promise<void> {
    const failed = this.state.failed;
    return failed ? this.send(failed.body, failed.clientId) : Promise.resolve();
  }

  /** The visitor changed the text of a failed message: it becomes a new one. */
  forgetFailed() {
    if (this.state.failed) this.set({ failed: null });
  }

  /** Asks for a person. The chat then says whether the office is open and may ask for a contact. */
  async askPerson(): Promise<void> {
    const person = await this.authorized((token) => this.options.transport.person(token));
    this.set({ person: person.contact_needed ? { kind: "asked", person } : { kind: "done" }, aiAnswers: false, answerPending: false });
    await this.loadMissed().catch(() => undefined);
  }

  async saveContact(contact: WidgetContact): Promise<void> {
    await this.authorized((token) => this.options.transport.contact(token, contact));
    this.set({ person: { kind: "done" } });
  }

  skipContact() {
    this.set({ person: { kind: "done" } });
  }

  /** Books what the card shows, with the name and phone that the card asked for. */
  async confirm(proposalId: string, contact: WidgetContact): Promise<void> {
    const message = await this.authorized((token) => this.options.transport.confirm(token, proposalId, contact));
    this.merge([message]);
  }

  setOpen(open: boolean) {
    this.set({ open, unread: open ? 0 : this.state.unread });
  }

  close() {
    this.stop.abort();
  }
}
