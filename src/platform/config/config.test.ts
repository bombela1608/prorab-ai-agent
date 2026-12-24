import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ConfigError, EXAMPLE_LINK_SECRET, EXAMPLE_WIDGET_SECRET, fileStoreOrigin, loadConfig, LOOPBACK_HOSTS, settingWarnings } from "./index";

const example = Object.fromEntries(
  readFileSync(".env.example", "utf8")
    .split("\n")
    .filter((line) => /^[A-Z_]+=/.test(line))
    .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
);

function errorOf(env: Record<string, string | undefined>, role?: Parameters<typeof loadConfig>[1]): ConfigError {
  try {
    loadConfig(env, role);
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error("loadConfig accepted the settings");
}

describe("loadConfig", () => {
  it("accepts the values of .env.example", () => {
    expect(loadConfig(example)).toMatchObject({ FILES_ADAPTER: "s3", SMTP_PORT: 1025, FILES_FORCE_PATH_STYLE: true });
  });

  it("names a missing DATABASE_URL", () => {
    const error = errorOf({ ...example, DATABASE_URL: undefined });
    expect(error.settings).toEqual(["DATABASE_URL"]);
    expect(error.message).toContain("DATABASE_URL is missing");
  });

  it("treats an empty value as missing", () => {
    expect(errorOf({ ...example, DATABASE_URL: "" }).settings).toEqual(["DATABASE_URL"]);
  });

  it("names every wrong setting at once", () => {
    const error = errorOf({ ...example, FILES_ADAPTER: "ftp", SMTP_PORT: "many" });
    expect(error.settings.sort()).toEqual(["FILES_ADAPTER", "SMTP_PORT"]);
  });

  it("asks for the settings that the chosen adapter needs", () => {
    const error = errorOf({ ...example, FILES_BUCKET: undefined, SMTP_HOST: undefined });
    expect(error.settings.sort()).toEqual(["FILES_BUCKET", "SMTP_HOST"]);
    expect(errorOf({ ...example, GEOCODER_ADAPTER: "amazon-location" }).settings).toEqual(["GEOCODER_REGION"]);
  });

  it("trusts one proxy unless told otherwise, and refuses a number that is not whole", () => {
    expect(loadConfig({ ...example, TRUSTED_PROXIES: undefined }).TRUSTED_PROXIES).toBe(1);
    expect(loadConfig({ ...example, TRUSTED_PROXIES: "2" }).TRUSTED_PROXIES).toBe(2);
    expect(errorOf({ ...example, TRUSTED_PROXIES: "-1" }).settings).toEqual(["TRUSTED_PROXIES"]);
    expect(errorOf({ ...example, TRUSTED_PROXIES: "many" }).settings).toEqual(["TRUSTED_PROXIES"]);
  });

  describe("the fake language model, which must never answer real visitors (PILOT-I1)", () => {
    const fake = { ...example, AI_MODEL: "fake:written", AI_FAKE_ANSWERS_FILE: "/tmp/answers.json" };

    it("runs on this computer, as the e2e worker does without NODE_ENV=production", () => {
      expect(loadConfig({ ...fake, NODE_ENV: undefined }, "worker").AI_MODEL).toBe("fake:written");
    });

    it("refuses an APP_URL online even when NODE_ENV is not production", () => {
      const error = errorOf({ ...fake, NODE_ENV: undefined, APP_URL: "https://app.prorabagent.com" });
      expect(error.settings).toEqual(["AI_MODEL"]);
      expect(error.message).toContain("AI_MODEL must not be fake unless APP_URL is on this computer");
    });

    it("refuses the image even when NODE_ENV is not production and APP_URL is on this computer", () => {
      const error = errorOf({ ...fake, NODE_ENV: undefined, APP_VERSION: "abc123" });
      expect(error.settings).toEqual(["AI_MODEL"]);
      expect(error.message).toContain("AI_MODEL must not be fake in a built image");
    });

    it("refuses a fake fallback in the same way", () => {
      const error = errorOf({ ...example, NODE_ENV: undefined, APP_URL: "https://app.prorabagent.com", AI_MODEL: "openrouter:org/model-2026-01-01", AI_FALLBACK_MODEL: "fake:written" });
      expect(error.settings).toEqual(["AI_FALLBACK_MODEL"]);
    });
  });

  describe("in production", () => {
    const production = { ...example, NODE_ENV: "production", APP_URL: "https://app.example.com" };

    it("accepts real adapters and an https APP_URL", () => {
      expect(loadConfig(production)).toMatchObject({ APP_URL: "https://app.example.com" });
    });

    it("refuses every fake adapter", () => {
      const fakes = { FILES_ADAPTER: "fake", EMAIL_ADAPTER: "fake", EVENTS_ADAPTER: "fake", LIVE_ADAPTER: "fake", ERRORS_ADAPTER: "fake", GEOCODER_ADAPTER: "fake" };
      const error = errorOf({ ...production, ...fakes });
      expect(error.settings.sort()).toEqual(Object.keys(fakes).sort());
      expect(error.message).toContain("FILES_ADAPTER must not be fake in production");
    });

    it("refuses the fake language model and a name that moves (PILOT-B3)", () => {
      const error = errorOf({ ...production, AI_MODEL: "fake:written", AI_FALLBACK_MODEL: "openrouter:org/model-latest" });
      expect(error.settings.sort()).toEqual(["AI_FALLBACK_MODEL", "AI_MODEL"]);
      expect(error.message).toContain("AI_MODEL must not be fake in production");
    });

    it("refuses a file of fake answers without a fake language model (PILOT-I1)", () => {
      expect(loadConfig({ ...example, AI_MODEL: "fake:written", AI_FAKE_ANSWERS_FILE: "/tmp/answers.json" }).AI_FAKE_ANSWERS_FILE).toBe("/tmp/answers.json");
      const error = errorOf({ ...production, AI_MODEL: "openrouter:org/model-2026-01-01", AI_FAKE_ANSWERS_FILE: "/tmp/answers.json" });
      expect(error.settings).toEqual(["AI_FAKE_ANSWERS_FILE"]);
      expect(error.message).toContain("AI_FAKE_ANSWERS_FILE is needed only with a fake AI_MODEL");
    });

    it("refuses an http APP_URL", () => {
      const error = errorOf({ ...production, APP_URL: "http://app.example.com" });
      expect(error.settings).toEqual(["APP_URL"]);
      expect(error.message).toContain("APP_URL must use https in production");
    });

    it("accepts an http APP_URL on this computer, for the production build in the end-to-end tests", () => {
      expect(loadConfig({ ...production, APP_URL: "http://localhost:3001" }).APP_URL).toBe("http://localhost:3001");
      expect(loadConfig({ ...production, APP_URL: "http://127.0.0.1:3001" }).APP_URL).toBe("http://127.0.0.1:3001");
    });

    // #177, decided by the owner 2026-12-19: the built image (its APP_VERSION is never "local") refuses settings that
    // only belong on this computer or in the release task. The production build of the end-to-end tests keeps them.
    describe("in the built image (#177)", () => {
      const KEY = `prod-1:${"k".repeat(43)}`;
      const image = {
        ...production,
        APP_VERSION: "abc123",
        WIDGET_TOKEN_KEYS: KEY,
        LINK_SIGNING_KEYS: KEY,
        PURGE_DATABASE_URL: undefined,
        GEOCODER_ADAPTER: "amazon-location",
        GEOCODER_REGION: "us-east-1",
      };

      it("accepts its own widget key, no purge login and a public APP_URL", () => {
        expect(loadConfig(image, "app")).toMatchObject({ APP_VERSION: "abc123" });
        expect(loadConfig(image, "worker")).toMatchObject({ APP_VERSION: "abc123" });
      });

      // #567: without a trusted proxy no request has an address, and every limit per IP shares one counter.
      it("starts with TRUSTED_PROXIES=0, and warns that limits per IP then count all requests together", () => {
        expect(settingWarnings(loadConfig(image, "app"))).toEqual([]);
        const warnings = settingWarnings(loadConfig({ ...image, TRUSTED_PROXIES: "0" }, "app"));
        expect(warnings).toEqual([expect.stringContaining("TRUSTED_PROXIES is 0")]);
        // The production build on this computer, as in the end-to-end tests, gets no warning.
        expect(settingWarnings(loadConfig({ ...production, TRUSTED_PROXIES: "0" }))).toEqual([]);
      });

      it("refuses the widget key of .env.example, which anyone can read", () => {
        expect(example.WIDGET_TOKEN_KEYS).toContain(EXAMPLE_WIDGET_SECRET);
        const error = errorOf({ ...image, WIDGET_TOKEN_KEYS: `${KEY},${example.WIDGET_TOKEN_KEYS}` });
        expect(error.settings).toEqual(["WIDGET_TOKEN_KEYS"]);
        expect(error.message).toContain("WIDGET_TOKEN_KEYS must not hold the key of .env.example");
      });

      it("refuses the link key of .env.example (PILOT-B4)", () => {
        expect(example.LINK_SIGNING_KEYS).toContain(EXAMPLE_LINK_SECRET);
        const error = errorOf({ ...image, LINK_SIGNING_KEYS: `${KEY},${example.LINK_SIGNING_KEYS}` });
        expect(error.settings).toEqual(["LINK_SIGNING_KEYS"]);
        expect(error.message).toContain("LINK_SIGNING_KEYS must not hold the key of .env.example");
      });

      it("refuses the purge login in the application and the worker; the release task may hold it", () => {
        const purge = { ...image, PURGE_DATABASE_URL: "postgresql://prorab_purge:secret@db:5432/prorab" };
        for (const role of ["app", "worker"] as const) {
          const error = errorOf(purge, role);
          expect(error.settings).toEqual(["PURGE_DATABASE_URL"]);
          expect(error.message).toContain("PURGE_DATABASE_URL must not reach the");
        }
        expect(loadConfig(purge, "task").PURGE_DATABASE_URL).toBe(purge.PURGE_DATABASE_URL);
      });

      it("refuses AI_MODEL until the model has passed the test conversations (PILOT-B3)", () => {
        const error = errorOf({ ...image, AI_MODEL: "openrouter:org/model-v1" });
        expect(error.settings).toEqual(["AI_MODEL"]);
        expect(error.message).toContain("AI_MODEL must be on approvedModels");
      });

      it("refuses made-up positions of addresses (PILOT-B6)", () => {
        expect(example.GEOCODER_ADAPTER).toBe("simulated");
        const error = errorOf({ ...image, GEOCODER_ADAPTER: "simulated" });
        expect(error.settings).toEqual(["GEOCODER_ADAPTER"]);
        expect(error.message).toContain("GEOCODER_ADAPTER must not be simulated online");
        expect(loadConfig({ ...image, GEOCODER_ADAPTER: undefined, GEOCODER_REGION: undefined }, "worker").GEOCODER_ADAPTER).toBeUndefined();
      });

      it("refuses an APP_URL on this computer", () => {
        for (const url of ["http://localhost:3000", "https://127.0.0.1"]) {
          const error = errorOf({ ...image, APP_URL: url });
          expect(error.settings).toEqual(["APP_URL"]);
          expect(error.message).toContain("APP_URL must not be on this computer");
        }
      });
    });

    it("keeps the settings of .env.example in the production build of the end-to-end tests", () => {
      expect(loadConfig({ ...example, NODE_ENV: "production", APP_URL: "http://localhost:3001" }, "app")).toMatchObject({ APP_VERSION: "local" });
    });

    it("accepts fake adapters and http outside production", () => {
      expect(loadConfig({ ...example, NODE_ENV: "test", APP_URL: "http://app.example.com", EMAIL_ADAPTER: "fake" })).toMatchObject({ EMAIL_ADAPTER: "fake" });
    });
  });
});

describe("WIDGET_TOKEN_KEYS (#177)", () => {
  it("refuses one key id twice: a token is checked only with the first key of its id", () => {
    const error = errorOf({ ...example, WIDGET_TOKEN_KEYS: `a-1:${"x".repeat(43)},a-1:${"y".repeat(43)}` });
    expect(error.settings).toEqual(["WIDGET_TOKEN_KEYS"]);
    expect(error.message).toContain("WIDGET_TOKEN_KEYS has the key id a-1 twice");
  });

  it("refuses a secret shorter than 32 bytes", () => {
    expect(errorOf({ ...example, WIDGET_TOKEN_KEYS: `a-1:${"x".repeat(42)}` }).settings).toEqual(["WIDGET_TOKEN_KEYS"]);
  });
});

describe("LINK_SIGNING_KEYS (PILOT-B4)", () => {
  it("refuses one key id twice and a short secret, as WIDGET_TOKEN_KEYS does", () => {
    const error = errorOf({ ...example, LINK_SIGNING_KEYS: `a-1:${"x".repeat(43)},a-1:${"y".repeat(43)}` });
    expect(error.settings).toEqual(["LINK_SIGNING_KEYS"]);
    expect(error.message).toContain("LINK_SIGNING_KEYS has the key id a-1 twice");
    expect(errorOf({ ...example, LINK_SIGNING_KEYS: `a-1:${"x".repeat(42)}` }).settings).toEqual(["LINK_SIGNING_KEYS"]);
  });
});

describe("LOOPBACK_HOSTS (#177)", () => {
  it("cannot be changed by the code that reads it", () => {
    expect(Object.isFrozen(LOOPBACK_HOSTS)).toBe(true);
  });
});

describe("fileStoreOrigin", () => {
  it("is the endpoint when the bucket is in the path, as with RustFS", () => {
    expect(fileStoreOrigin(example)).toBe("http://localhost:9000");
  });

  it("is the host of the bucket on Amazon S3", () => {
    const aws = { ...example, FILES_ENDPOINT: undefined, FILES_FORCE_PATH_STYLE: "false", FILES_REGION: "eu-central-1" };
    expect(fileStoreOrigin(aws)).toBe("https://prorab-files.s3.eu-central-1.amazonaws.com");
  });

  it("is undefined without an S3 file store", () => {
    expect(fileStoreOrigin({ ...example, FILES_ADAPTER: "fake" })).toBeUndefined();
  });

  it("names a missing bucket", () => {
    expect(() => fileStoreOrigin({ ...example, FILES_BUCKET: "" })).toThrow(ConfigError);
  });
});
