import { z } from "zod";

/**
 * All settings of the application and the worker, read once at the start.
 * `.env.example` lists each one with its meaning and its local value.
 */

/** The adapters that have a fake in memory. A fake loses files, emails and events, so production refuses it. */
const ADAPTER_SETTINGS = ["FILES_ADAPTER", "EMAIL_ADAPTER", "EVENTS_ADAPTER", "LIVE_ADAPTER", "ERRORS_ADAPTER", "EMBEDDINGS_ADAPTER"] as const;
const FAKE_ADAPTER = "fake";
const PRODUCTION = "production";
/**
 * Hosts on which production accepts an http APP_URL. Such an address never leaves this computer;
 * the end-to-end tests run the production build on it.
 */
export const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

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

    SIGN_UP_CODE: z.string().min(1).optional(),
    /**
     * Proxies in front of the application that add the client address to X-Forwarded-For: 1 for the load balancer.
     * Entries before theirs come from the browser and are not trusted.
     */
    TRUSTED_PROXIES: z.coerce.number().int().min(0).default(1),
    /**
     * Keys that sign the tokens of chat visitors (PILOT-B1), as `id:secret` separated by commas. The first one signs;
     * each one checks, so a key change ends no session (PILOT-I4). Without it the widget endpoints answer 404.
     */
    WIDGET_TOKEN_KEYS: z
      .string()
      .regex(/^[a-z0-9-]+:[A-Za-z0-9_-]{43,}(,[a-z0-9-]+:[A-Za-z0-9_-]{43,})*$/, "must be id:secret pairs, each secret 32 bytes or more in base64url")
      .optional(),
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

/** Thrown when a setting is missing or wrong. The message names each setting. */
export class ConfigError extends Error {
  readonly settings: string[];

  constructor(problems: { setting: string; problem: string }[]) {
    super(`Settings are missing or wrong: ${problems.map((p) => `${p.setting} ${p.problem}`).join("; ")}`);
    this.name = "ConfigError";
    this.settings = problems.map((p) => p.setting);
  }
}

/** Reads and checks all settings. Throws ConfigError that names every wrong setting. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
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
  return result.data;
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
