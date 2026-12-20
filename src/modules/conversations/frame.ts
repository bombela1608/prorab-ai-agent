import { readFile } from "node:fs/promises";
import path from "node:path";
import { mockEnabled } from "@/mocks/api";
import { platformUrl, widgetOrigin } from "@/platform/hosts";
import { errorFields, log } from "@/platform/log";
import { CHAT_ASSETS, FRAME_PARAMS, FRAME_PATH } from "../../../widget/protocol";
import { localeOf, text, type Locale } from "../../../widget/frame/text";
import { frameAncestors, hostRefusal, keyOrigins, publicWidget } from "./widget";

// The script /widget.js and the chat page /frame on widget.<platform> (PILOT-F1). `npm run widget:build` builds both
// from widget/; this module only sends them, with the settings of the widget of the key.

/** The key of the widget of the mock (MOCK_API=1): the chat answers from widget/frame/mock.ts without a database. */
export const MOCK_WIDGET_KEY = "wk_mock";
/** The color of a widget without its own, as on the wireframes. */
export const DEFAULT_COLOR = "#1a73e8";
/** How long a browser keeps /widget.js. A changed color or a switched-off widget reaches pages within this time. */
export const WIDGET_SCRIPT_MAX_AGE_SECONDS = 300;

const LOADER = path.join(process.cwd(), "widget/dist/loader.js");
const MANIFEST = path.join(process.cwd(), "public/chat/.vite/manifest.json");
/** The entry of the chat page in the manifest of its build: `input` of widget/vite.config.mts. */
const FRAME_ENTRY = "widget/frame/main.tsx";
/** Status of /frame while the build of the chat page is broken or missing: try again later. */
const BUILD_MISSING_STATUS = 503;

const KEY = /^wk_[A-Za-z0-9_-]{1,64}$/;

/**
 * The hosts whose https links the chat may make clickable: ours, and below them the address of each company, and the
 * websites that the owner allowed to show the chat, so links to the company's own site work (#151). Origins with a
 * wildcard or without https give no host.
 */
function linkHosts(allowedOrigins: readonly string[]): string[] {
  const sites = allowedOrigins.flatMap((origin) => {
    if (!origin.startsWith("https://") || origin.includes("*")) return [];
    try {
      return [new URL(origin).hostname];
    } catch {
      return [];
    }
  });
  return [...new Set([platformUrl().hostname, ...sites])];
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

type FrameWidget = { allowedOrigins: string[]; color: string | null; mock: boolean };

/** The widget of the key, or the mock one. Null when the chat cannot start. */
async function widgetOf(key: string | null): Promise<FrameWidget | null> {
  if (!key || !KEY.test(key)) return null;
  if (key === MOCK_WIDGET_KEY && mockEnabled()) return { allowedOrigins: ["'self'", "http://localhost:*"], color: null, mock: true };
  const widget = await publicWidget(key);
  return widget ? { ...widget, mock: false } : null;
}

const built = new Map<string, Promise<string>>();

/**
 * A file of the build of the chat. A production server reads each once, because every page view of every website with
 * the widget asks for them; `npm run dev` reads them each time, so a new build shows at once.
 */
function builtFile(file: string): Promise<string> {
  if (process.env.NODE_ENV !== "production") return readFile(file, "utf8");
  let content = built.get(file);
  if (!content) {
    content = readFile(file, "utf8");
    built.set(file, content);
    // A failed read is tried again by the next request.
    content.catch(() => built.delete(file));
  }
  return content;
}

/**
 * GET /widget.js?key=…: the button for the page of a company. For a key whose chat cannot start, and for a widget
 * without allowed websites, where every page refuses the frame, it is an empty script: the page shows no button and
 * no error.
 * Cost: one read of the widget per page view, kept by the browser for 5 minutes.
 */
export async function widgetScript(request: Request): Promise<Response> {
  const refused = hostRefusal(request);
  if (refused) return refused;
  const key = new URL(request.url).searchParams.get(FRAME_PARAMS.key);
  const widget = await widgetOf(key);
  const headers = { "content-type": "text/javascript; charset=utf-8", "cache-control": `public, max-age=${WIDGET_SCRIPT_MAX_AGE_SECONDS}`, "x-content-type-options": "nosniff" };
  if (!widget || widget.allowedOrigins.length === 0) return new Response("/* The chat is not available. */\n", { headers });
  const settings = { frameUrl: `${widgetOrigin()}${FRAME_PATH}`, key, color: widget.color ?? DEFAULT_COLOR };
  // The build gives `var ProrabChat = …`. Inside a function it stays out of the globals of the page.
  const loader = await builtFile(LOADER);
  return new Response(`(function(){${loader}\nProrabChat.start(${JSON.stringify(settings)});})();\n`, { headers });
}

/**
 * The script and style of the chat page, from the manifest of its build. Null when the manifest cannot be read or has no
 * entry of the chat page; the file is then read again by the next request, so a repaired build works without a restart.
 */
async function frameAssets(): Promise<{ script: string; styles: string[] } | null> {
  try {
    const manifest = JSON.parse(await builtFile(MANIFEST)) as Record<string, { file?: string; css?: string[] } | undefined>;
    const entry = manifest[FRAME_ENTRY];
    if (!entry?.file) throw new Error(`The manifest of the chat page has no entry ${FRAME_ENTRY}.`);
    return { script: `${CHAT_ASSETS}${entry.file}`, styles: (entry.css ?? []).map((file) => `${CHAT_ASSETS}${file}`) };
  } catch (error) {
    built.delete(MANIFEST);
    log.error("The build of the chat page is missing or broken", errorFields(error));
    return null;
  }
}

/**
 * The Content-Security-Policy of the chat page: only our own scripts, styles and calls, no pictures from elsewhere, and
 * framing only by the allowed websites of the widget (PILOT-B1).
 */
export function framePolicy(allowedOrigins: string[]): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "connect-src 'self'",
    "img-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    frameAncestors(allowedOrigins),
  ].join("; ");
}

/**
 * The policy of the page for a key that cannot start a chat: it tells the button on the page to go away, which a cached
 * /widget.js may still show. Only the websites of the key may frame it, as the chat page; for an unknown key, none. The
 * owner decided that no page of ours is framed by every website (#218).
 */
async function unavailablePolicy(key: string | null): Promise<string> {
  return framePolicy(key && KEY.test(key) ? await keyOrigins(key) : []);
}

function framePage(locale: Locale, assets: { script: string; styles: string[] }, body: Record<string, string>): string {
  const attributes = Object.entries(body)
    .map(([name, value]) => ` data-${name}="${escapeHtml(value)}"`)
    .join("");
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(text(locale, "title"))}</title>
${assets.styles.map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`).join("\n")}
<script type="module" src="${escapeHtml(assets.script)}"></script>
</head>
<body${attributes}>
<div id="chat"></div>
</body>
</html>
`;
}

const pageHeaders = (policy: string) => ({
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "content-security-policy": policy,
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
});

/**
 * GET /frame?key=…&lang=…: the chat page in the frame. The browser refuses to show it on every website that the owner
 * did not allow. An unknown or switched-off key gets 404 with a page that tells the button to go away (`unavailable`).
 * Cost: one read of the widget and of the build manifest, at the same time.
 */
export async function chatFrame(request: Request): Promise<Response> {
  const refused = hostRefusal(request);
  if (refused) return refused;
  const params = new URL(request.url).searchParams;
  const key = params.get(FRAME_PARAMS.key);
  const locale = localeOf(params.get(FRAME_PARAMS.locale));
  const [widget, assets] = await Promise.all([widgetOf(key), frameAssets()]);
  if (!assets) return new Response(text(locale, "unavailable"), { status: BUILD_MISSING_STATUS, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  if (!widget) return new Response(framePage(locale, assets, { locale, unavailable: "1" }), { status: 404, headers: pageHeaders(await unavailablePolicy(key)) });
  const body: Record<string, string> = { key: key!, locale, hosts: linkHosts(widget.allowedOrigins).join(",") };
  if (widget.mock) body.mock = "1";
  return new Response(framePage(locale, assets, body), { headers: pageHeaders(framePolicy(widget.allowedOrigins)) });
}
