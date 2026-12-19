import { readFile } from "node:fs/promises";
import path from "node:path";
import { config } from "@/platform/config";
import { mockEnabled } from "@/mocks/api";
import { frameAncestors, hostRefusal, publicWidget, widgetHost } from "./widget";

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
/** Where Next.js serves public/chat, as `base` in widget/vite.config.mts. */
const CHAT_ASSETS = "/chat/";
const FRAME_ENTRY = "widget/frame/main.tsx";

const KEY = /^wk_[A-Za-z0-9_-]{1,64}$/;

/** The hosts whose https links the chat may make clickable: ours, and below them the address of each company. */
function ourHosts(): string[] {
  return [new URL(config().APP_URL).hostname.replace(/^app\./, "")];
}

/** The origin of the widget host, such as https://widget.prorabagent.com. */
function widgetOrigin(): string {
  return `${new URL(config().APP_URL).protocol}//${widgetHost()}`;
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** The widget of the key, or the mock one. Null when the chat cannot start. */
async function widgetOf(key: string | null): Promise<{ allowedOrigins: string[]; color: string | null; mock: boolean } | null> {
  if (!key || !KEY.test(key)) return null;
  if (key === MOCK_WIDGET_KEY && mockEnabled()) return { allowedOrigins: ["'self'", "http://localhost:*"], color: null, mock: true };
  const widget = await publicWidget(key);
  return widget ? { ...widget, mock: false } : null;
}

/**
 * GET /widget.js?key=…: the button for the page of a company. For a key whose chat cannot start it is an empty script,
 * so the page shows no button and no error.
 * Cost: one read of the widget per page view, kept by the browser for 5 minutes.
 */
const built = new Map<string, Promise<string>>();

/**
 * A file of the build of the chat. A production server reads each once, because every page view of every website with
 * the widget asks for them; `npm run dev` reads them each time, so a new build shows at once.
 */
function builtFile(path: string): Promise<string> {
  if (process.env.NODE_ENV !== "production") return readFile(path, "utf8");
  let file = built.get(path);
  if (!file) {
    file = readFile(path, "utf8");
    built.set(path, file);
    // A failed read is tried again by the next request.
    file.catch(() => built.delete(path));
  }
  return file;
}

export async function widgetScript(request: Request): Promise<Response> {
  const refused = hostRefusal(request);
  if (refused) return refused;
  const widget = await widgetOf(new URL(request.url).searchParams.get("key"));
  const headers = { "content-type": "text/javascript; charset=utf-8", "cache-control": `public, max-age=${WIDGET_SCRIPT_MAX_AGE_SECONDS}`, "x-content-type-options": "nosniff" };
  if (!widget) return new Response("/* The chat is not available. */\n", { headers });
  const key = new URL(request.url).searchParams.get("key")!;
  const settings = { frameUrl: `${widgetOrigin()}/frame`, key, color: widget.color ?? DEFAULT_COLOR };
  // The build gives `var ProrabChat = …`. Inside a function it stays out of the globals of the page.
  const loader = await builtFile(LOADER);
  return new Response(`(function(){${loader}\nProrabChat.start(${JSON.stringify(settings)});})();\n`, { headers });
}

/** The script and style of the chat page, from the manifest of its build. */
async function frameAssets(): Promise<{ script: string; styles: string[] }> {
  const manifest = JSON.parse(await builtFile(MANIFEST)) as Record<string, { file: string; css?: string[] }>;
  const entry = manifest[FRAME_ENTRY];
  return { script: `${CHAT_ASSETS}${entry.file}`, styles: (entry.css ?? []).map((file) => `${CHAT_ASSETS}${file}`) };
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
 * GET /frame?key=…&lang=…: the chat page in the frame. An unknown or switched-off key gets 404. The browser refuses to
 * show it on every website that the owner did not allow.
 * Cost: one read of the widget and of the build manifest.
 */
export async function chatFrame(request: Request): Promise<Response> {
  const refused = hostRefusal(request);
  if (refused) return refused;
  const params = new URL(request.url).searchParams;
  const key = params.get("key");
  const widget = await widgetOf(key);
  if (!widget) return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  const locale = params.get("lang") === "es" ? "es" : "en";
  const { script, styles } = await frameAssets();
  const html = `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Chat</title>
${styles.map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`).join("\n")}
<script type="module" src="${escapeHtml(script)}"></script>
</head>
<body data-key="${escapeHtml(key!)}" data-locale="${locale}" data-hosts="${escapeHtml(ourHosts().join(","))}"${widget.mock ? ' data-mock="1"' : ""}>
<div id="chat"></div>
</body>
</html>
`;
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": framePolicy(widget.allowedOrigins),
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
}
