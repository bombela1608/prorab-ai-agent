// A worker for the test "the worker is killed in the middle of 100 events": it handles events of one type until it is
// killed. Each handler writes its result with the id of the event, so a repeated event gives no second result.
import { createPostgresEventBus } from "@/platform/events/postgres";
import { asSystem } from "@/platform/tenancy";

const type = process.argv[2];
/** Slow enough that the test can kill the worker in the middle. */
const HANDLER_MS = 20;

async function main() {
  const bus = createPostgresEventBus();
  bus.on(type, async (event) => {
    await new Promise((resolve) => setTimeout(resolve, HANDLER_MS));
    await asSystem((tx) => tx.$executeRaw`insert into test_event_result (event_id) values (${event.id}::uuid) on conflict do nothing`);
  });
  for (;;) {
    if ((await bus.deliver(new Date())) === 0) await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

void main();
