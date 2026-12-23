// Creates the bucket of FILES_BUCKET in the local S3 service. Online AWS CDK makes it.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { config } from "@/platform/config";
import { createBucketIfMissing } from "@/platform/files/s3";
import { loadLocalEnvironment } from "./local-environment";

/**
 * Pages on any port of localhost may upload: the e2e servers take a free port when 3000 or 3001 is held (e2e/ports.ts).
 * Only the local S3 service gets this rule; online the bucket of infra/ allows the address of the app alone.
 */
export const LOCAL_ORIGINS = ["http://localhost:*"];

/** Hosts of the local S3 service: this computer, or a service of docker-compose.yml such as `files` (a name without dots). */
const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[::1\]|::1)$/;
const COMPOSE_SERVICE = /^[a-z0-9][a-z0-9_-]*$/;

/**
 * Throws unless `endpoint` is the local S3 service. The script gives the bucket the rule that any port of localhost may
 * upload (LOCAL_ORIGINS), so it must never touch a bucket in AWS: without FILES_ENDPOINT the SDK would go to AWS with
 * whatever credentials the shell has (review of #673).
 */
export function assertLocalEndpoint(endpoint: string | undefined): void {
  if (!endpoint) throw new Error("FILES_ENDPOINT is not set: create-bucket only makes the bucket of the local S3 service. Online AWS CDK makes it.");
  let host: string;
  try {
    host = new URL(endpoint).hostname;
  } catch {
    throw new Error(`FILES_ENDPOINT is not an address: ${endpoint}`);
  }
  if (!LOOPBACK.test(host) && !COMPOSE_SERVICE.test(host)) {
    throw new Error(`FILES_ENDPOINT ${host} is not the local S3 service (localhost or a service of docker-compose.yml): create-bucket stops. Online AWS CDK makes the bucket.`);
  }
}

async function main() {
  loadLocalEnvironment();
  const settings = config();
  if (settings.FILES_ADAPTER === "s3") {
    assertLocalEndpoint(settings.FILES_ENDPOINT);
    await createBucketIfMissing({
      bucket: settings.FILES_BUCKET!,
      region: settings.FILES_REGION!,
      endpoint: settings.FILES_ENDPOINT,
      accessKeyId: settings.FILES_ACCESS_KEY_ID,
      secretAccessKey: settings.FILES_SECRET_ACCESS_KEY,
      forcePathStyle: settings.FILES_FORCE_PATH_STYLE,
    }, [new URL(settings.APP_URL).origin, ...LOCAL_ORIGINS]);
    console.log(`Bucket ${settings.FILES_BUCKET} is ready.`);
  }
}

// Real paths, not a URL with a path: import.meta.url writes a space as %20 and follows links (/var is /private/var on
// a Mac), and the script would do nothing there.
if (fileURLToPath(import.meta.url) === realpathSync(process.argv[1] ?? ".")) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
