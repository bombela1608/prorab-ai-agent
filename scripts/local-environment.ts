// Reading .env.local for the scripts, without the modules of the application: scripts/support.ts and the light scripts
// such as create-bucket.ts use it.

/** Reads .env.local if it exists. Online the release task gives the environment. */
export function loadLocalEnvironment() {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // Without the file the environment alone is used.
  }
}
