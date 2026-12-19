import { describe, expect, it } from "vitest";
import { t } from "@/ui/messages";
import { metadata } from "./page";

describe("the start page", () => {
  it("is named in the browser tab as in the menu, also once the list of steps is closed (#258)", () => {
    expect(metadata.title).toBe(t("shell.nav.dashboard"));
  });
});
