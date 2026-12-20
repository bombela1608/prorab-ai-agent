import { describe, expect, it } from "vitest";
import type { KnowledgeVersionStatus } from "@/generated/graphql/staff";
import { anyReading, documentType, fixText, matchPercent, rowState, titleOf, type KnowledgeRow } from "./knowledge-shared";

// PILOT-F3: the rules of the knowledge page.

const row = (status: KnowledgeVersionStatus): KnowledgeRow => ({
  id: status,
  version: 1,
  title: "Price list",
  audience: "CUSTOMER",
  current: { id: `${status}-v`, status, error: null, chunkCount: 3, updatedAt: "2026-12-19T10:00:00.000Z", file: { id: "f", name: "price-list.pdf" } },
});

describe("the state of a document", () => {
  it("shows uploaded and processing both as being read", () => {
    expect(rowState("UPLOADED")).toBe("reading");
    expect(rowState("PROCESSING")).toBe("reading");
    expect(rowState("PUBLISHED")).toBe("ready");
    expect(rowState("FAILED")).toBe("failed");
    expect(rowState("ARCHIVED")).toBe("withdrawn");
    expect(rowState(null)).toBe("none");
  });

  it("asks again only while a file is being read", () => {
    expect(anyReading([row("PUBLISHED"), row("FAILED")])).toBe(false);
    expect(anyReading([row("PUBLISHED"), row("PROCESSING")])).toBe(true);
  });
});

describe("a failed file", () => {
  it("says how to fix it for each error of PILOT-B2", () => {
    const texts = ["no_text", "password", "damaged", "too_long", "service_unavailable"].map(fixText);
    expect(new Set(texts).size).toBe(texts.length);
    expect(fixText("password")).toMatch(/Remove the password/);
    expect(fixText("no_text")).toMatch(/scan without text/);
  });

  it("gets the general text for a code it does not know, never the code itself", () => {
    expect(fixText("virus_found")).toBe(fixText(null));
    expect(fixText("virus_found")).not.toContain("virus_found");
  });
});

describe("upload and search", () => {
  it("names a new document after its file, without the type", () => {
    expect(titleOf("Price list 2026.pdf")).toBe("Price list 2026");
    expect(titleOf("handbook.v2.md")).toBe("handbook.v2");
    expect(titleOf(".notes")).toBe(".notes");
  });

  it("shows a match as a share in percent", () => {
    expect(matchPercent(0.914)).toBe(91);
    expect(matchPercent(1.2)).toBe(100);
  });
});

describe("the type of a chosen file", () => {
  it("takes the type the browser gives, else the one of the ending", () => {
    expect(documentType({ name: "rules.md", type: "text/x-markdown" })).toBe("text/x-markdown");
    expect(documentType({ name: "Rules.MD", type: "" })).toBe("text/markdown");
    expect(documentType({ name: "notes.txt", type: "" })).toBe("text/plain");
    expect(documentType({ name: "photo.heic", type: "" })).toBe("");
    expect(documentType({ name: "README", type: "" })).toBe("");
  });
});
