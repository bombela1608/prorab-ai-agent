/** Runs once when the server starts. In Node.js it checks all settings, so a wrong setting stops the server at once. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { checkSettingsOrStop } = await import("./instrumentation-node");
    checkSettingsOrStop();
  }
}
