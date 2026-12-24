import { ConfigError, loadConfig, settingWarnings } from "@/platform/config";
import { log } from "@/platform/log";

/** Stops the process if a setting is missing or wrong. The message names the setting. Writes a warning for a gap. */
export function checkSettingsOrStop(): void {
  try {
    for (const warning of settingWarnings(loadConfig(process.env, "app"))) log.warn(warning);
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}
