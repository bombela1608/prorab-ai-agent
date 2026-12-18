import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ConfigError, fileStoreOrigin, loadConfig } from "./index";

const example = Object.fromEntries(
  readFileSync(".env.example", "utf8")
    .split("\n")
    .filter((line) => /^[A-Z_]+=/.test(line))
    .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
);

function errorOf(env: Record<string, string | undefined>): ConfigError {
  try {
    loadConfig(env);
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
  });

  it("trusts one proxy unless told otherwise, and refuses a number that is not whole", () => {
    expect(loadConfig({ ...example, TRUSTED_PROXIES: undefined }).TRUSTED_PROXIES).toBe(1);
    expect(loadConfig({ ...example, TRUSTED_PROXIES: "2" }).TRUSTED_PROXIES).toBe(2);
    expect(errorOf({ ...example, TRUSTED_PROXIES: "-1" }).settings).toEqual(["TRUSTED_PROXIES"]);
    expect(errorOf({ ...example, TRUSTED_PROXIES: "many" }).settings).toEqual(["TRUSTED_PROXIES"]);
  });

  describe("in production", () => {
    const production = { ...example, NODE_ENV: "production", APP_URL: "https://app.example.com" };

    it("accepts real adapters and an https APP_URL", () => {
      expect(loadConfig(production)).toMatchObject({ APP_URL: "https://app.example.com" });
    });

    it("refuses every fake adapter", () => {
      const fakes = { FILES_ADAPTER: "fake", EMAIL_ADAPTER: "fake", EVENTS_ADAPTER: "fake", LIVE_ADAPTER: "fake", ERRORS_ADAPTER: "fake" };
      const error = errorOf({ ...production, ...fakes });
      expect(error.settings.sort()).toEqual(Object.keys(fakes).sort());
      expect(error.message).toContain("FILES_ADAPTER must not be fake in production");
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

    it("accepts fake adapters and http outside production", () => {
      expect(loadConfig({ ...example, NODE_ENV: "test", APP_URL: "http://app.example.com", EMAIL_ADAPTER: "fake" })).toMatchObject({ EMAIL_ADAPTER: "fake" });
    });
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
