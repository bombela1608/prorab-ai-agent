import { expect, it } from "vitest";
import type { Transaction } from "@/platform/db";
import { newId } from "@/platform/ids";
import { eventBusContract } from "./contract";
import { createFakeEventBus } from "./fake";

const bus = createFakeEventBus();

eventBusContract("fake", () => ({ bus, committed: (run) => run({} as Transaction) }));

it("gives only the events of one company when delivery is limited to it", async () => {
  const own = createFakeEventBus();
  const type = `test.${newId()}`;
  const seen: string[] = [];
  own.on(type, async (event) => void seen.push(event.tenantId));
  const event = (tenantId: string) => ({ id: newId(), type, tenantId, occurredAt: new Date(), entity: { type: "test", id: newId() }, data: {} });
  const [mine, other] = [newId(), newId()];
  await own.publish({} as Transaction, event(other));
  await own.publish({} as Transaction, event(mine));
  await own.deliver(new Date(), { tenantId: mine });
  expect(seen).toEqual([mine]);
  await own.deliver(new Date());
  expect(seen).toEqual([mine, other]);
});
