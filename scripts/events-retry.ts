// `npm run events:retry -- <id>`: starts a failed event again. The worker takes it in its next round.
import { isUuid } from "@/platform/ids";
import { retryFailedEvent } from "@/platform/events/postgres";

async function main() {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // Without the file the environment alone is used.
  }
  const id = process.argv[2];
  if (!id || !isUuid(id)) {
    console.error("Give the id of a failed event: npm run events:retry -- <id>");
    process.exit(1);
  }
  if (!(await retryFailedEvent(id))) {
    console.error(`No failed event has the id ${id}.`);
    process.exit(1);
  }
  console.log(`Event ${id} waits again. The worker takes it in its next round.`);
  process.exit(0);
}

void main();
