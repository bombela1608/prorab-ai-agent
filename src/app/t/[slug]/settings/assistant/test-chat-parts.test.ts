import { describe, expect, it } from "vitest";
import { asksText, cardLines, tryMessagesOf, type TryProposal } from "./test-chat-parts";

const PROPOSAL: TryProposal = {
  services: ["AC repair", "Camera check"],
  startsAt: "2026-12-22T18:00:00.000Z",
  timeZone: "America/Los_Angeles",
  address: "12 Main St, Los Angeles, CA 90012",
  price: { amount: "26000", currency: "USD" },
  missing: ["PHONE"],
};
const NOW = Date.parse("2026-12-21T12:00:00Z");

describe("the test chat", () => {
  it("sends the whole chat with the new question last", () => {
    const entries = [
      { id: "1", fromCustomer: true, body: "Hello", answer: null },
      { id: "2", fromCustomer: false, body: "Hi!", answer: { body: "Hi!", handoffReason: null, citations: [], proposal: null } },
    ];
    expect(tryMessagesOf(entries, "  How much?  ")).toEqual([
      { fromCustomer: true, body: "Hello" },
      { fromCustomer: false, body: "Hi!" },
      { fromCustomer: true, body: "How much?" },
    ]);
  });

  it("shows the card in the time zone of the card, with the address only when there is one", () => {
    expect(cardLines(PROPOSAL, "UTC", NOW)).toEqual([
      { label: "Service", value: "AC repair, Camera check" },
      { label: "Time", value: "Dec 22, 10:00" },
      { label: "Address", value: "12 Main St, Los Angeles, CA 90012" },
      { label: "Price", value: "$260.00" },
    ]);
    expect(cardLines({ ...PROPOSAL, address: null, timeZone: null }, "UTC", NOW).map((line) => line.label)).toEqual(["Service", "Time", "Price"]);
    expect(cardLines({ ...PROPOSAL, timeZone: null }, "UTC", NOW)[1].value).toBe("Dec 22, 18:00");
  });

  it("names what AI would still ask for", () => {
    expect(asksText(["NAME", "PHONE"])).toBe("AI would still ask for: name and phone.");
    expect(asksText(["PHONE"])).toBe("AI would still ask for: phone.");
    expect(asksText([])).toBeNull();
  });
});
