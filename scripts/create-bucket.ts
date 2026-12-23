// Creates the bucket of FILES_BUCKET in the local S3 service. Online AWS CDK makes it.
import { config } from "@/platform/config";
import { createBucketIfMissing } from "@/platform/files/s3";
import { loadLocalEnvironment } from "./local-environment";

/**
 * Pages on any port of localhost may upload: the e2e servers take a free port when 3000 or 3001 is held (e2e/ports.ts).
 * Only the local S3 service gets this rule; online the bucket of infra/ allows the address of the app alone.
 */
export const LOCAL_ORIGINS = ["http://localhost:*"];

async function main() {
  loadLocalEnvironment();
  const settings = config();
  if (settings.FILES_ADAPTER === "s3") {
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

if (import.meta.url === `file://${process.argv[1]}`) void main();
