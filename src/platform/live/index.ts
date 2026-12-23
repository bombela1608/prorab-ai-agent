import { config } from "@/platform/config";
import type { Transaction } from "@/platform/db";
import { createFakeLiveUpdates } from "./fake";
import { createPostgresLiveUpdates } from "./postgres";

/** A short note that something changed. Pages load the record again; the note holds no personal data. */
export interface LiveMessage {
  type: string;
  id: string;
  /** The record the changed one belongs to, such as the conversation of a message, so a listener can skip others before reading. */
  parentId?: string;
}

/**
 * Tells open pages that something changed.
 * A message reaches only the listeners of the same company and topic. Messages can be lost, so pages also load again on focus.
 */
export interface LiveUpdates {
  notify(tenantId: string, topic: string, message: LiveMessage): Promise<void>;
  /**
   * Sends the message with the transaction: only if it commits, and after the commit where the adapter can. The event
   * bus wakes the worker with it (#107). The fake has no transactions and sends at once.
   */
  notifyOnCommit(tx: Transaction, tenantId: string, topic: string, message: LiveMessage): Promise<void>;
  /**
   * Starts to listen. Returns the function that stops listening. `onMessage` runs in the context of this call, with the
   * rights of its request (#734), so never listen inside a database transaction (withTenant, asSystem).
   */
  listen(tenantId: string, topic: string, onMessage: (message: LiveMessage) => void): Promise<() => Promise<void>>;
  /** Ends all listening of this process. */
  close(): Promise<void>;
}

let current: LiveUpdates | undefined;

/** Returns the live updates that LIVE_ADAPTER selects. */
export function liveUpdates(): LiveUpdates {
  if (!current) {
    const settings = config();
    current =
      settings.LIVE_ADAPTER === "postgres" ? createPostgresLiveUpdates(settings.DATABASE_URL) : createFakeLiveUpdates();
  }
  return current;
}
