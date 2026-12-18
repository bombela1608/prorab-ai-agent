// Creates the bucket of FILES_BUCKET in the local S3 service. Online AWS CDK makes it.
import { config } from "@/platform/config";
import { createBucketIfMissing } from "@/platform/files/s3";

/** The production build that the integration tests run against, as REAL_PORT in playwright.config.ts. */
const INTEGRATION_ORIGIN = "http://localhost:3001";

async function main() {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // Without the file the environment alone is used.
  }
  const settings = config();
  if (settings.FILES_ADAPTER === "s3") {
    await createBucketIfMissing({
      bucket: settings.FILES_BUCKET!,
      region: settings.FILES_REGION!,
      endpoint: settings.FILES_ENDPOINT,
      accessKeyId: settings.FILES_ACCESS_KEY_ID,
      secretAccessKey: settings.FILES_SECRET_ACCESS_KEY,
      forcePathStyle: settings.FILES_FORCE_PATH_STYLE,
    }, [new URL(settings.APP_URL).origin, INTEGRATION_ORIGIN]);
    console.log(`Bucket ${settings.FILES_BUCKET} is ready.`);
  }
}

void main();
