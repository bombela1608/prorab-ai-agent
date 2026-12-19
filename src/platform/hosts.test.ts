import { describe, expect, it } from "vitest";
import { hostServes, platformUrl, widgetHost, widgetOrigin } from "./hosts";

describe("the hosts of the platform", () => {
  it("come from APP_URL without app., in one place", () => {
    expect(platformUrl("https://app.prorabagent.com").href).toBe("https://prorabagent.com/");
    expect(platformUrl("http://localhost:3000").host).toBe("localhost:3000");
    expect(widgetHost()).toBe("widget.localhost:3000");
    expect(widgetOrigin()).toBe("http://widget.localhost:3000");
  });
});

// #179: the widget host answers only the paths of the widget, and every other host none of them.
describe("the paths that each host answers", () => {
  const WIDGET = "widget.localhost:3000";
  const APP = "localhost:3000";
  /** The load balancer calls /health with the address of the task as host. */
  const TASK = "10.0.1.23:3000";
  const table: [path: string, widget: boolean, app: boolean][] = [
    ["/widget.js", true, false],
    ["/widget/sessions", true, false],
    ["/widget/messages", true, false],
    ["/widget", true, false],
    ["/frame", true, false],
    ["/chat/assets/main-abc123.js", true, false],
    ["/", false, true],
    ["/account/sign-in", false, true],
    ["/t/alpha/orders", false, true],
    ["/t/alpha/graphql", false, true],
    ["/health", false, true],
    ["/favicon.ico", false, true],
    ["/_next/static/chunks/app.js", false, true],
    ["/widgets", false, true],
    ["/frames", false, true],
    ["/chat", false, true],
    ["/widget.jsx", false, true],
  ];
  for (const [path, widget, app] of table) {
    it(`${path}: ${widget ? "widget host only" : "application host only"}`, () => {
      expect(hostServes(WIDGET, path)).toBe(widget);
      expect(hostServes(APP, path)).toBe(app);
      expect(hostServes(TASK, path)).toBe(app);
    });
  }
});
