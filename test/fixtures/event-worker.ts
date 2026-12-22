// A worker for the tests of killed workers in src/platform/events/postgres.test.ts. It handles events of one type and
// one company until it is killed; the events of other test files in the same database stay theirs. Each handler writes its result with the id of the event, so a repeated event gives no second result.
// With the mode `outside`, the handler stands for a call to an outside service: it writes that it started, in the
// group `ai`, and never ends.
import { createPostgresEventBus } from "@/platform/events/postgres";
import { asSystem } from "@/platform/tenancy";

const type = process.argv[2];
const tenantId = process.argv[3];
const outside = process.argv[4] === "outside";
/** Slow enough that the test can kill the worker in the middle. */
const HANDLER_MS = 20;
/** Pause of the loop when nothing was delivered. */
const IDLE_MS = 50;

async function main() {
  const bus = createPostgresEventBus();
  const record = (id: string) => asSystem((tx) => tx.$executeRaw`insert into test_event_result (event_id) values (${id}::uuid) on conflict do nothing`);
  if (outside) {
    bus.on(type, async (event) => {
      await record(event.id);
      await new Promise(() => {});
    }, { group: "ai" });
    await bus.start(new Date(), { tenantId });
    for (;;) await new Promise((resolve) => setTimeout(resolve, IDLE_MS));
  }
  bus.on(type, async (event) => {
    await new Promise((resolve) => setTimeout(resolve, HANDLER_MS));
    await record(event.id);
  });
  for (;;) {
    if ((await bus.deliver(new Date(), { tenantId })) === 0) await new Promise((resolve) => setTimeout(resolve, IDLE_MS));
  }
}

void main();
