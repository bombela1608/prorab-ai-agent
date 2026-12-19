import { ConfigError, loadConfig } from "@/platform/config";

/** Stops the process if a setting is missing or wrong. The message names the setting. */
export function checkSettingsOrStop(): void {
  try {
    loadConfig(process.env, "app");
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}
