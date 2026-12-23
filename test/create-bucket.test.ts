import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assertLocalEndpoint } from "../scripts/create-bucket";

// create-bucket gives the bucket the rule that any port of localhost may upload, so it runs only against the local S3
// service, never a bucket in AWS (review of #673).

describe("create-bucket", () => {
  it("runs against the local S3 service: this computer or a service of docker-compose.yml", () => {
    for (const endpoint of ["http://localhost:9000", "http://127.0.0.1:9000", "http://[::1]:9000", "http://files:9000", "http://prorab-files-1:9000"]) {
      expect(() => assertLocalEndpoint(endpoint)).not.toThrow();
    }
  });

  it("stops without FILES_ENDPOINT, where the SDK would go to AWS", () => {
    expect(() => assertLocalEndpoint(undefined)).toThrow(/FILES_ENDPOINT is not set/);
    expect(() => assertLocalEndpoint("")).toThrow(/FILES_ENDPOINT is not set/);
  });

  it("stops for any other host, such as S3 in AWS", () => {
    for (const endpoint of ["https://s3.us-east-1.amazonaws.com", "https://prorab-files.s3.amazonaws.com", "http://10.0.0.5:9000", "https://files.example.com"]) {
      expect(() => assertLocalEndpoint(endpoint)).toThrow(/is not the local S3 service/);
    }
    expect(() => assertLocalEndpoint("not a url")).toThrow(/is not an address/);
  });

  it("runs its main part when started from a folder with a space or behind a link", () => {
    const script = readFileSync("scripts/create-bucket.ts", "utf8");
    expect(script).not.toContain("import.meta.url === `file://${process.argv[1]}`");
    expect(script).toContain('fileURLToPath(import.meta.url) === realpathSync(process.argv[1] ?? ".")');
  });
});
