import { describe, expect, it } from "vitest";
import { onWebsitesField, seenRecently, websitesOf, widgetCode, wrongWebsite } from "./website-model";

describe("widgetCode", () => {
  it("loads the widget of the widget host with the key", () => {
    expect(widgetCode("https://widget.prorabagent.com", "wk_abc")).toBe('<script src="https://widget.prorabagent.com/widget.js?key=wk_abc" defer></script>');
  });
});

describe("seenRecently", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  it("is true within 24 hours and false after or without a visit", () => {
    expect(seenRecently("2026-12-19T12:00:00Z", now)).toBe(true);
    expect(seenRecently("2026-12-19T11:59:59Z", now)).toBe(false);
    expect(seenRecently(null, now)).toBe(false);
  });
});

describe("the allowed websites", () => {
  it("are one per line, without empty lines", () => {
    expect(websitesOf(" https://a.com \n\n https://b.com\r\n")).toEqual(["https://a.com", "https://b.com"]);
  });

  it("name the first line that is not a website", () => {
    expect(wrongWebsite("https://www.example.com\nhttps://shop.example.com/")).toBeNull();
    expect(wrongWebsite("https://www.example.com\nexample.com")).toBe("example.com");
    expect(wrongWebsite("https://www.example.com/contact")).toBe("https://www.example.com/contact");
    expect(wrongWebsite("ftp://example.com")).toBe("ftp://example.com");
  });

  it("take http only for this computer", () => {
    expect(wrongWebsite("http://localhost:3000")).toBeNull();
    expect(wrongWebsite("http://www.example.com")).toBe("http://www.example.com");
  });

  it("show a refusal of the server at the field of all websites, named by its line", () => {
    const errors = [
      { code: "VALIDATION", message: "Enter a website as https://www.example.com.", field: ["input", "allowedOrigins", "1"] },
      { code: "VALIDATION", message: "Enter the name.", field: ["input", "name"] },
    ];
    expect(onWebsitesField(errors, ["https://a.com", "http://localhost"], (line) => `wrong ${line}`)).toEqual([
      { code: "VALIDATION", message: "wrong http://localhost", field: ["input", "allowedOrigins"] },
      errors[1],
    ]);
  });
});
