import { describe, expect, it } from "vitest";
import { newId } from "@/platform/ids";
import { asSystem } from "@/platform/tenancy";
import type { LiveMessage, LiveUpdates } from "./index";

// How long a test waits for a message that must arrive, and for one that must not.
const ARRIVAL_WAIT_MS = 2_000;
const SILENCE_WAIT_MS = 300;

function collect() {
  const messages: LiveMessage[] = [];
  const arrived = (count: number) =>
    new Promise<void>((resolve, reject) => {
      const started = Date.now();
      const check = () => {
        if (messages.length >= count) resolve();
        else if (Date.now() - started > ARRIVAL_WAIT_MS) reject(new Error(`${messages.length} of ${count} messages arrived`));
        else setTimeout(check, 10);
      };
      check();
    });
  return { messages, onMessage: (m: LiveMessage) => void messages.push(m), arrived };
}

const silence = () => new Promise((resolve) => setTimeout(resolve, SILENCE_WAIT_MS));

/** Tests that every LiveUpdates adapter must pass. */
export function liveUpdatesContract(name: string, live: () => LiveUpdates) {
  describe(`LiveUpdates contract: ${name}`, () => {
    it("gives a message to a listener of the same company and topic", async () => {
      const tenant = newId();
      const got = collect();
      const stop = await live().listen(tenant, "orders", got.onMessage);
      const message = { type: "sales_order", id: newId() };
      await live().notify(tenant, "orders", message);
      await got.arrived(1);
      expect(got.messages).toEqual([message]);
      await stop();
    });

    it("keeps the record a message belongs to", async () => {
      const tenant = newId();
      const got = collect();
      const stop = await live().listen(tenant, "conversations", got.onMessage);
      const message = { type: "message", id: newId(), parentId: newId() };
      await live().notify(tenant, "conversations", message);
      await got.arrived(1);
      expect(got.messages).toEqual([message]);
      await stop();
    });

    it("gives no message of another company or topic", async () => {
      const tenant = newId();
      const got = collect();
      const stop = await live().listen(tenant, "orders", got.onMessage);
      await live().notify(newId(), "orders", { type: "sales_order", id: newId() });
      await live().notify(tenant, "invoices", { type: "invoice", id: newId() });
      await silence();
      expect(got.messages).toEqual([]);
      await stop();
    });

    it("gives a message sent with a transaction once it has committed", async () => {
      const tenant = newId();
      const got = collect();
      const stop = await live().listen(tenant, "orders", got.onMessage);
      const message = { type: "sales_order", id: newId() };
      await asSystem((tx) => live().notifyOnCommit(tx, tenant, "orders", message));
      await got.arrived(1);
      expect(got.messages).toEqual([message]);
      await stop();
    });

    it("gives no message after listening stopped", async () => {
      const tenant = newId();
      const got = collect();
      const stop = await live().listen(tenant, "orders", got.onMessage);
      await stop();
      await live().notify(tenant, "orders", { type: "sales_order", id: newId() });
      await silence();
      expect(got.messages).toEqual([]);
    });
  });
}
