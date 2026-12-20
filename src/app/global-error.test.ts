import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { t } from "@/ui/messages";
import GlobalError from "./global-error";

// The build copies this page to the static 500.html, which has no nonce, so its scripts never run (#351).
describe("the page shown when the whole app fails", () => {
  const html = renderToStaticMarkup(createElement(GlobalError));

  it("says what happened with the text of the message files", () => {
    expect(html).toContain(t("errors.internal"));
    expect(html).toContain(t("errors.pageFailedHint"));
  });

  it("reloads the page with a plain link, which works without scripts", () => {
    expect(html).toContain(`<a href="">${t("errors.reload")}</a>`);
    expect(html).not.toContain("<button");
  });
});
