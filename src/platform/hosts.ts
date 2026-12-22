import { config } from "@/platform/config";
import { DEMO_SLUG_PREFIX } from "@/modules/company/lists";

// The hosts of the platform, worked out in this one place: the application at app.<platform>, the chat widget at
// widget.<platform> (PILOT-F1), and which paths each of them answers (#179).

/**
 * The address of the platform: APP_URL without `app.`, such as https://prorabagent.com for https://app.prorabagent.com.
 * The widget host and the hosts whose links the chat may show come from it.
 */
export function platformUrl(appUrl: string = config().APP_URL): URL {
  const url = new URL(appUrl);
  url.hostname = url.hostname.replace(/^app\./, "");
  return url;
}

/** The host of the widget with its port: widget.<platform>, where the application is at app.<platform>. */
export function widgetHost(): string {
  return `widget.${platformUrl().host}`;
}

/** The origin of the widget host, such as https://widget.prorabagent.com. */
export function widgetOrigin(): string {
  return `${platformUrl().protocol}//${widgetHost()}`;
}

/**
 * The host that the browser asked for. Next.js builds `request.url` from the host the server listens on, not from the
 * request, so the Host header decides; the load balancer passes it on unchanged.
 */
export function requestHost(request: Request): string {
  return request.headers.get("host") ?? new URL(request.url).host;
}

/**
 * The paths of the widget host: the REST paths of the chat (/widget/...), the loader /widget.js, the chat page /frame
 * and its build under /chat/ (CHAT_ASSETS in widget/paths.mjs, FRAME_PATH in widget/protocol.ts).
 */
const WIDGET_PATH = /^\/(widget(\/|\.js$|$)|frame$|chat\/)/;

/**
 * Whether a host answers a path. The widget host answers only the widget paths, and every other host (the application,
 * and the load balancer, which calls /health with the address of the task as host) none of them.
 */
export function hostServes(host: string, pathname: string): boolean {
  return WIDGET_PATH.test(pathname) === (host === widgetHost());
}

/** Hosts of the platform itself under <platform>, which are no company: app.<platform> and widget.<platform>. */
const OWN_HOSTS: ReadonlySet<string> = new Set(["app", "widget"]);
/** One label of a hostname in the form of a company address (SLUG_PATTERN in src/modules/company/lists.ts). */
const COMPANY_LABEL = /^[a-z][a-z0-9-]*$/;

/**
 * The address of the company of a host `{slug}.<platform>`, or null for the application, the widget and every other
 * host, and for the hosts of the demo company. The company of a portal request comes only from here (PILOT-B4, decided).
 * Cost: no query.
 */
export function companySlugOfHost(host: string): string | null {
  const suffix = `.${platformUrl().host}`;
  const name = host.toLowerCase();
  if (!name.endsWith(suffix)) return null;
  const label = name.slice(0, -suffix.length);
  // The demo company and its copies have no portal (PILOT-B11): their hosts answer as no company. Cost: none.
  return COMPANY_LABEL.test(label) && !OWN_HOSTS.has(label) && !label.startsWith(DEMO_SLUG_PREFIX) ? label : null;
}
