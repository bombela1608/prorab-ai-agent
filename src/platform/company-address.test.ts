import { describe, expect, it } from "vitest";
import { slugOfAddress } from "./company-address";

describe("the slug of an address", () => {
  it("is the part after /t/", () => {
    expect(slugOfAddress("http://localhost/t/alpha/graphql")).toBe("alpha");
    expect(slugOfAddress("http://localhost/t/caf%C3%A9/graphql")).toBe("café");
  });

  it("is null for another address", () => {
    expect(slugOfAddress("http://localhost/account/graphql")).toBeNull();
    expect(slugOfAddress("http://localhost/t/")).toBeNull();
  });

  // #142: decodeURIComponent threw, and the endpoint answered 500 instead of NOT_FOUND.
  it("is null for broken percent-encoding", () => {
    expect(slugOfAddress("http://localhost/t/%E0%A4%A/graphql")).toBeNull();
  });
});
