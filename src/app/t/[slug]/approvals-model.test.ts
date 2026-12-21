import { describe, expect, it } from "vitest";
import { APPROVALS_SHOWN, waitingQuotesOf } from "./approvals-model";

// PILOT-F7 D11 (#495): what "To approve" shows of the view To approve.

const usd = (amount: string) => ({ amount, currency: "USD" });
const node = (id: string, author: string, discount = "0") => ({
  id,
  number: `Q-${id}`,
  customer: { displayName: `Customer ${id}` },
  total: usd("10000"),
  discount: usd(discount),
  createdBy: { id: author, name: `Member ${author}` },
});

describe("waitingQuotesOf", () => {
  it("leaves out the person's own quotes, shows at most five, and keeps the count of the list", () => {
    const nodes = [node("1", "me"), ...["2", "3", "4", "5", "6", "7"].map((id) => node(id, "other", id === "2" ? "500" : "0"))];
    const { quotes, total } = waitingQuotesOf({ totalCount: 9, nodes }, "me");
    expect(quotes.map((quote) => quote.id)).toEqual(["2", "3", "4", "5", "6"]);
    expect(quotes).toHaveLength(APPROVALS_SHOWN);
    expect(quotes[0]).toEqual({ id: "2", number: "Q-2", customer: "Customer 2", total: usd("10000"), author: "Member other", discount: usd("500") });
    expect(quotes[1].discount).toBeNull();
    expect(total).toBe(9);
  });
});
