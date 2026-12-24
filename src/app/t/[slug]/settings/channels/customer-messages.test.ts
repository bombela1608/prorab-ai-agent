import { describe, expect, it } from "vitest";
import { customerMessagesOf, isCustomerMessageSetting } from "./customer-messages";

describe("customerMessagesOf", () => {
  it("shows a switch only for the settings the server has, on only when true", () => {
    expect(customerMessagesOf([{ key: "messages.send", value: true }, { key: "receipts.send", value: "yes" }])).toEqual([
      { kind: "messages", on: true },
      { kind: "receipts", on: false },
    ]);
    expect(customerMessagesOf([{ key: "receipts.send", value: false }, { key: "reminders.visits", value: true }])).toEqual([{ kind: "receipts", on: false }]);
    expect(customerMessagesOf([])).toEqual([]);
  });

  it("knows the two keys and no other", () => {
    expect(isCustomerMessageSetting("messages.send")).toBe(true);
    expect(isCustomerMessageSetting("receipts.send")).toBe(true);
    expect(isCustomerMessageSetting("reminders.visits")).toBe(false);
  });
});
