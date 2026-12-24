import { z } from "zod";
import { FAKE_PROVIDER, modelSettingProblems } from "@/modules/ai/model/settings";

/**
 * All settings of the application and the worker, read once at the start.
 * `.env.example` lists each one with its meaning and its local value.
 */

/** The adapters that have a fake in memory. A fake loses files, emails and events, so production refuses it. */
const ADAPTER_SETTINGS = ["FILES_ADAPTER", "EMAIL_ADAPTER", "EVENTS_ADAPTER", "LIVE_ADAPTER", "ERRORS_ADAPTER", "EMBEDDINGS_ADAPTER", "GEOCODER_ADAPTER", "PAYMENTS_ADAPTER"] as const;
const FAKE_ADAPTER = "fake";
const PRODUCTION = "production";
/**
 * Hosts on which production accepts an http APP_URL. Such an address never leaves this computer;
 * the end-to-end tests run the production build on it. Frozen, so no reader can widen it (#177).
 */
export const LOOPBACK_HOSTS: readonly string[] = Object.freeze(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The APP_VERSION of a build on this computer, such as the production build of the end-to-end tests. The image always
 * has another one: the Dockerfile sets it, and a release sets the Git commit. See `isImage`.
 */
const LOCAL_VERSION = "local";

/**
 * The secret of the widget key in .env.example. Anyone can read it, so the image refuses it (#177). The test of the
 * settings checks that .env.example still holds it.
 */
export const EXAMPLE_WIDGET_SECRET = "bG9jYWwgd2lkZ2V0IGtleSwgbmV2ZXIgdXNlZCBvbmxpbmUgISEhISE";

/** The secret of the link key in .env.example, refused by the image as EXAMPLE_WIDGET_SECRET is (PILOT-B4). */
export const EXAMPLE_LINK_SECRET = "bG9jYWwgbGluayBrZXksIG5ldmVyIHVzZWQgb25saW5lICEhISEhISE";

/** Settings that hold signing keys as `id:secret` pairs, with the secret of .env.example that the image refuses. */
const KEY_SETTINGS = [
  ["WIDGET_TOKEN_KEYS", EXAMPLE_WIDGET_SECRET],
  ["LINK_SIGNING_KEYS", EXAMPLE_LINK_SECRET],
] as const;

/** Characters of a 32-byte secret in base64url without padding: the shortest widget key secret. */
const WIDGET_SECRET_MIN_CHARS = 43;
const WIDGET_KEY = `[a-z0-9-]+:[A-Za-z0-9_-]{${WIDGET_SECRET_MIN_CHARS},}`;
const KEY_PAIRS = new RegExp(`^${WIDGET_KEY}(,${WIDGET_KEY})*$`);
const KEY_PAIRS_MESSAGE = "must be id:secret pairs, each secret 32 bytes or more in base64url";

/**
 * The process that reads the settings. Only the release task (`task`) may hold the purge login; the application and the
 * worker check it at start.
 */
export type ProcessRole = "app" | "worker" | "task";
const ROLE_NAMES: Record<Exclude<ProcessRole, "task">, string> = { app: "application", worker: "worker" };

/**
 * The daily cost of AI per company until we know the real cost: an answer costs less than $0.001, so 1 US dollar covers more
 * than 1,000 answers: a pilot company does not meet it in normal use, and a flood of messages stops early (PILOT-B3,
 * docs/tech-stack.md).
 */
export const AI_DAILY_COST_LIMIT_USD = 1;

const boolean = z.enum(["true", "false"]).transform((value) => value === "true");

const schema = z
  .object({
    NODE_ENV: z.string().optional(),
    APP_VERSION: z.string().min(1).default("local"),
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
    APP_URL: z.url({ protocol: /^https?$/ }).transform((value) => value.replace(/\/+$/, "")),

    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    /** The login of the purge job (docs/multi-tenancy.md). Only the release task has it, so the application and the worker never do. */
    PURGE_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),

    FILES_ADAPTER: z.enum(["s3", "fake"]),
    FILES_BUCKET: z.string().min(1).optional(),
    FILES_REGION: z.string().min(1).optional(),
    FILES_ENDPOINT: z.url().optional(),
    FILES_ACCESS_KEY_ID: z.string().min(1).optional(),
    FILES_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    FILES_FORCE_PATH_STYLE: boolean.default(false),

    EMAIL_ADAPTER: z.enum(["smtp", "fake"]),
    EMAIL_FROM: z.email(),
    SMTP_HOST: z.string().min(1).optional(),
    SMTP_PORT: z.coerce.number().int().positive().optional(),
    SMTP_SECURE: boolean.default(false),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASSWORD: z.string().min(1).optional(),

    EVENTS_ADAPTER: z.enum(["postgres", "fake"]),
    LIVE_ADAPTER: z.enum(["postgres", "fake"]),
    ERRORS_ADAPTER: z.enum(["log", "fake"]),
    /**
     * Vectors of texts for the knowledge of AI (PILOT-B2). Without it, search uses words only and documents fail with
     * `service_unavailable`: online it waits for the container in infra/.
     */
    EMBEDDINGS_ADAPTER: z.enum(["tei", "fake"]).optional(),
    EMBEDDINGS_URL: z.url({ protocol: /^https?$/ }).optional(),
    /**
     * Positions of addresses for travel times (PILOT-B6). Without it addresses have no position and travel takes 30
     * minutes: online it waits for the IAM action in infra/. `simulated` is for a local machine only.
     */
    GEOCODER_ADAPTER: z.enum(["amazon-location", "simulated", "fake"]).optional(),
    GEOCODER_REGION: z.string().min(1).optional(),
    /**
     * Card payments and their refunds (PILOT-B5). Only the fake is built: the adapter `stripe` waits for the account of
     * the owner. Without it, a card refund waits, and cash, check and bank refunds work.
     */
    PAYMENTS_ADAPTER: z.enum(["fake"]).optional(),

    /**
     * The language model of the chat and the one that answers when it fails (PILOT-B3), as `<provider>:<model>`. Without
     * AI_MODEL conversations go to people. Online only models of approvedModels start (src/modules/ai/model/settings.ts).
     */
    AI_MODEL: z.string().min(1).optional(),
    AI_FALLBACK_MODEL: z.string().min(1).optional(),
    /**
     * A JSON file of written answers for the fake model, which the end-to-end tests of the chat write while the worker
     * runs (PILOT-I1): each call takes the first answer of the file. Only with AI_MODEL=fake:written, never in production.
     */
    AI_FAKE_ANSWERS_FILE: z.string().min(1).optional(),
    /**
     * The cost of AI that one company may use in one day, in US dollars (PILOT-B3, decided). After it, conversations go
     * to people until midnight in the company's time zone.
     */
    AI_DAILY_COST_LIMIT: z.coerce.number().min(0).default(AI_DAILY_COST_LIMIT_USD),

    SIGN_UP_CODE: z.string().min(1).optional(),
    /**
     * The public demo (PILOT-B11): true lets `/auth/demo` start demo sessions. Off by default, because it opens a login
     * without password; the owner switches it on. Off, `/auth/demo` answers 404 and open demo sessions end.
     */
    DEMO_ENABLED: boolean.default(false),
    /**
     * Proxies in front of the application that add the client address to X-Forwarded-For: 1 for the load balancer.
     * Entries before theirs come from the browser and are not trusted.
     */
    TRUSTED_PROXIES: z.coerce.number().int().min(0).default(1),
    /**
     * Keys that sign the tokens of chat visitors (PILOT-B1), as `id:secret` separated by commas. The first one signs;
     * each one checks, so a key change ends no session (PILOT-I4). Without it the widget endpoints answer 404.
     */
    WIDGET_TOKEN_KEYS: z.string().regex(KEY_PAIRS, KEY_PAIRS_MESSAGE).optional(),
    /**
     * Keys that sign the links of quotes, invoices and visits for customers (PILOT-B4), in the form of WIDGET_TOKEN_KEYS.
     * The first one signs; each one checks, so links that were sent keep working during a key change (PILOT-I4).
     * Without it no link is made, and every link answers "not found".
     */
    LINK_SIGNING_KEYS: z.string().regex(KEY_PAIRS, KEY_PAIRS_MESSAGE).optional(),
  })
  .superRefine((config, issues) => {
    const require = (name: keyof typeof config, when: string) => {
      if (config[name] === undefined) {
        issues.addIssue({ code: "custom", path: [name], message: `is needed when ${when}` });
      }
    };
    if (config.FILES_ADAPTER === "s3") {
      require("FILES_BUCKET", "FILES_ADAPTER is s3");
      require("FILES_REGION", "FILES_ADAPTER is s3");
    }
    if (config.EMAIL_ADAPTER === "smtp") {
      require("SMTP_HOST", "EMAIL_ADAPTER is smtp");
      require("SMTP_PORT", "EMAIL_ADAPTER is smtp");
    }
    if (config.EMBEDDINGS_ADAPTER === "tei") require("EMBEDDINGS_URL", "EMBEDDINGS_ADAPTER is tei");
    if (config.GEOCODER_ADAPTER === "amazon-location") require("GEOCODER_REGION", "GEOCODER_ADAPTER is amazon-location");
    for (const { setting, problem } of modelSettingProblems(config, { online: isImage(config), production: config.NODE_ENV === PRODUCTION })) {
      issues.addIssue({ code: "custom", path: [setting], message: problem });
    }
    if (config.AI_FAKE_ANSWERS_FILE !== undefined && !config.AI_MODEL?.startsWith(`${FAKE_PROVIDER}:`)) {
      issues.addIssue({ code: "custom", path: ["AI_FAKE_ANSWERS_FILE"], message: `is needed only with a ${FAKE_PROVIDER} AI_MODEL` });
    }
    // The fake model writes canned answers to visitors. The e2e worker runs it without NODE_ENV=production (PILOT-I1),
    // so this does not rest on NODE_ENV alone: online, the APP_URL and the APP_VERSION of the image refuse it too.
    for (const setting of ["AI_MODEL", "AI_FALLBACK_MODEL"] as const) {
      // With NODE_ENV=production modelSettingProblems has refused it already.
      if (!config[setting]?.startsWith(`${FAKE_PROVIDER}:`) || config.NODE_ENV === PRODUCTION) continue;
      if (config.APP_VERSION !== LOCAL_VERSION) {
        issues.addIssue({ code: "custom", path: [setting], message: `must not be ${FAKE_PROVIDER} in a built image` });
      } else if (!LOOPBACK_HOSTS.includes(new URL(config.APP_URL).hostname)) {
        issues.addIssue({ code: "custom", path: [setting], message: `must not be ${FAKE_PROVIDER} unless APP_URL is on this computer` });
      }
    }
    for (const [name, example] of KEY_SETTINGS) {
      const pairs = (config[name] ?? "").split(",").filter(Boolean);
      // A token is checked only with the first key of its id, so a reused id would end every token of the other key.
      const ids = pairs.map((pair) => pair.slice(0, pair.indexOf(":")));
      for (const repeated of new Set(ids.filter((value, index) => ids.indexOf(value) !== index))) {
        issues.addIssue({ code: "custom", path: [name], message: `has the key id ${repeated} twice` });
      }
      if (isImage(config) && pairs.some((pair) => pair.slice(pair.indexOf(":") + 1) === example)) {
        issues.addIssue({ code: "custom", path: [name], message: "must not hold the key of .env.example" });
      }
    }
    if (isImage(config)) {
      if (LOOPBACK_HOSTS.includes(new URL(config.APP_URL).hostname)) {
        issues.addIssue({ code: "custom", path: ["APP_URL"], message: "must not be on this computer" });
      }
      // Made-up positions would offer times that cannot be kept.
      if (config.GEOCODER_ADAPTER === "simulated") {
        issues.addIssue({ code: "custom", path: ["GEOCODER_ADAPTER"], message: "must not be simulated online" });
      }
    }
    if (config.NODE_ENV === PRODUCTION) {
      for (const name of ADAPTER_SETTINGS) {
        if (config[name] === FAKE_ADAPTER) issues.addIssue({ code: "custom", path: [name], message: `must not be ${FAKE_ADAPTER} in production` });
      }
      const appUrl = new URL(config.APP_URL);
      if (appUrl.protocol !== "https:" && !LOOPBACK_HOSTS.includes(appUrl.hostname)) {
        issues.addIssue({ code: "custom", path: ["APP_URL"], message: "must use https in production" });
      }
    }
  });

export type Config = z.infer<typeof schema>;

/**
 * True for the built image in production: the application, the worker and the release task online (#177). A
 * production build on this computer, as in the end-to-end tests, keeps the values of .env.example.
 */
function isImage(settings: { NODE_ENV?: string; APP_VERSION: string }): boolean {
  return settings.NODE_ENV === PRODUCTION && settings.APP_VERSION !== LOCAL_VERSION;
}

/** What the role of the process forbids, as problems for ConfigError. */
function roleProblems(settings: Config, role: ProcessRole): { setting: string; problem: string }[] {
  if (role === "task" || !isImage(settings) || settings.PURGE_DATABASE_URL === undefined) return [];
  return [{ setting: "PURGE_DATABASE_URL", problem: `must not reach the ${ROLE_NAMES[role]}: only the release task holds the purge login` }];
}

/** Thrown when a setting is missing or wrong. The message names each setting. */
export class ConfigError extends Error {
  readonly settings: string[];

  constructor(problems: { setting: string; problem: string }[]) {
    super(`Settings are missing or wrong: ${problems.map((p) => `${p.setting} ${p.problem}`).join("; ")}`);
    this.name = "ConfigError";
    this.settings = problems.map((p) => p.setting);
  }
}

/**
 * Reads and checks all settings. Throws ConfigError that names every wrong setting. `role` is the process that starts:
 * the application and the worker pass theirs, so the image refuses the purge login there.
 */
export function loadConfig(env: Record<string, string | undefined> = process.env, role: ProcessRole = "task"): Config {
  // An empty value counts as a missing one, so `NAME=` in a file does not hide a mistake.
  const present = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ""));
  const result = schema.safeParse(present);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => ({
        setting: String(issue.path[0] ?? "settings"),
        problem: issue.code === "invalid_type" && issue.input === undefined ? "is missing" : issue.message,
      })),
    );
  }
  const forbidden = roleProblems(result.data, role);
  if (forbidden.length > 0) throw new ConfigError(forbidden);
  return result.data;
}

/**
 * Settings that start the process but leave a gap, as lines for the log at start (#567). TRUSTED_PROXIES=0 in the
 * image makes every request an unknown address: all limits per IP, such as that of the portal, then share one counter.
 */
export function settingWarnings(settings: Config): string[] {
  if (!isImage(settings)) return [];
  const warnings: string[] = [];
  if (settings.TRUSTED_PROXIES === 0) {
    warnings.push("TRUSTED_PROXIES is 0: no request has a known address, so every limit per IP counts all requests together.");
  }
  return warnings;
}

let current: Config | undefined;

/** Returns the settings of this process. Reads them at the first call. */
export function config(): Config {
  current ??= loadConfig();
  return current;
}

/**
 * The code a new company needs while sign-up is closed, or undefined when it is open. Pages only learn whether it is set.
 * Read on its own, because the mock API asks for it without the other settings.
 */
export function signUpCode(env: Record<string, string | undefined> = process.env): string | undefined {
  return env.SIGN_UP_CODE || undefined;
}

const fileStoreSchema = z.object({
  FILES_BUCKET: z.string().min(1),
  FILES_REGION: z.string().min(1),
  FILES_ENDPOINT: z.url().optional(),
  FILES_FORCE_PATH_STYLE: boolean.default(false),
});

/**
 * Origin of the file store, or undefined when FILES_ADAPTER is not s3. Browsers upload to it and load pictures from it
 * with the signed links of src/platform/files/s3.ts, so the Content-Security-Policy must allow it.
 * Read on its own, because next.config.ts writes it into the headers at build time, without the other settings.
 * The address follows the AWS SDK: the bucket is in the path with FILES_FORCE_PATH_STYLE, otherwise in the host.
 * Throws ConfigError when FILES_BUCKET, FILES_REGION or FILES_ENDPOINT is missing or wrong.
 */
export function fileStoreOrigin(env: Record<string, string | undefined> = process.env): string | undefined {
  if (env.FILES_ADAPTER !== "s3") return undefined;
  const settings = fileStoreSchema.safeParse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "")));
  if (!settings.success) {
    throw new ConfigError(settings.error.issues.map((issue) => ({ setting: String(issue.path[0]), problem: issue.message })));
  }
  const { FILES_BUCKET: bucket, FILES_REGION: region, FILES_ENDPOINT: endpoint, FILES_FORCE_PATH_STYLE: pathStyle } = settings.data;
  const service = new URL(endpoint ?? `https://s3.${region}.amazonaws.com`);
  if (!pathStyle) service.hostname = `${bucket}.${service.hostname}`;
  return service.origin;
}
