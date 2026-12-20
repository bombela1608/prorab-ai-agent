import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { createDatabase } from "@/platform/db";
import { contentSecurityPolicy } from "@/platform/pages/security-headers";
import { createLogin, createStaffCompany, staff } from "../../../test/staff";
import { chatFrame, DEFAULT_COLOR, framePolicy, MOCK_WIDGET_KEY, widgetScript } from "./frame";

// PILOT-F1: the script /widget.js and the chat page /frame, as the server sends them on widget.<platform>.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const WIDGET = "http://widget.localhost:3000";
const APP = "http://localhost:3000";
const WIDGET_SAVE = "mutation($input: WidgetInput!) { widgetSave(input: $input) { channelAccount { publicKey } errors { code } } }";

let key: string;
let otherKey: string;

async function widget(origins: string[], color?: string) {
  const login = await createLogin(owner, "Wanda Widget");
  const company = await createStaffCompany(owner, login);
  const answer = await staff(company.slug, login.cookie, WIDGET_SAVE, { input: { name: "Website", allowedOrigins: origins, ...(color ? { color } : {}) } });
  return { key: answer.data!.widgetSave.channelAccount.publicKey as string, company, login };
}

beforeAll(async () => {
  // The routes send the build of widget/.
  execFileSync("npx", ["tsx", "scripts/build-widget.ts"], { stdio: "pipe" });
  key = (await widget(["https://www.example.com", "https://shop.example.com"], "#0a7d32")).key;
  otherKey = (await widget([])).key;
});

afterAll(async () => {
  await owner.$disconnect();
});

describe("the chat page", () => {
  it("lets only the allowed websites of the widget show it", async () => {
    const answer = await chatFrame(new Request(`${WIDGET}/frame?key=${key}&lang=es`));
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-security-policy")).toBe(framePolicy(["https://www.example.com", "https://shop.example.com"]));
    expect(answer.headers.get("content-security-policy")).toContain("frame-ancestors https://www.example.com https://shop.example.com");
    const html = await answer.text();
    expect(html).toContain('<html lang="es">');
    expect(html).toContain(`data-key="${key}"`);
    // #151 item 8: links to the websites that show the chat can be clicked too.
    expect(html).toContain('data-hosts="localhost,www.example.com,shop.example.com"');
    expect(html).not.toContain("data-mock");
    // No inline script: the page runs only our own files.
    expect(html).not.toMatch(/<script>(?!<)/);
    expect(html).toMatch(/<script type="module" src="\/chat\/assets\/[^"]+\.js"><\/script>/);
  });

  it("lets no website show the chat of a widget without allowed websites", async () => {
    const answer = await chatFrame(new Request(`${WIDGET}/frame?key=${otherKey}`));
    expect(answer.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });

  it("answers 404 for an unknown key, a key in a wrong form, and on the host of the application", async () => {
    expect((await chatFrame(new Request(`${WIDGET}/frame?key=wk_unknownkey`))).status).toBe(404);
    expect((await chatFrame(new Request(`${WIDGET}/frame?key=<script>`))).status).toBe(404);
    expect((await chatFrame(new Request(`${APP}/frame?key=${key}`))).status).toBe(404);
  });

  it("tells the button to go away for a key that cannot start a chat, on any website, without the key", async () => {
    const answer = await chatFrame(new Request(`${WIDGET}/frame?key=wk_unknownkey&lang=es`));
    expect(answer.status).toBe(404);
    // No website may frame it for an unknown key (#218): no page of ours is framed by every website.
    expect(answer.headers.get("content-security-policy")).toBe(framePolicy([]));
    expect(answer.headers.get("content-security-policy")).not.toContain("*");
    const html = await answer.text();
    expect(html).toContain('data-unavailable="1"');
    expect(html).not.toContain("data-key");
    expect(html).toContain("<title>Chat</title>");
    expect(html).toMatch(/<script type="module" src="\/chat\/assets\/[^"]+\.js"><\/script>/);
  });

  it("answers 503 while the build has no chat page, and works again once it has, without a restart", async () => {
    const manifest = "public/chat/.vite/manifest.json";
    const good = readFileSync(manifest, "utf8");
    // A production server keeps the files of the build; the fault was a broken manifest kept until a restart.
    vi.stubEnv("NODE_ENV", "production");
    try {
      writeFileSync(manifest, "{}");
      const broken = await chatFrame(new Request(`${WIDGET}/frame?key=${key}`));
      expect(broken.status).toBe(503);
      expect(await broken.text()).toBe("The chat is not available.");
      writeFileSync(manifest, good);
      expect((await chatFrame(new Request(`${WIDGET}/frame?key=${key}`))).status).toBe(200);
    } finally {
      writeFileSync(manifest, good);
      vi.unstubAllEnvs();
    }
  });

  it("is found by the Host header, because Next.js names its own host in the URL of a request", async () => {
    const asNextGivesIt = (host: string) => new Request(`${APP}/frame?key=${key}`, { headers: { host } });
    expect((await chatFrame(asNextGivesIt("widget.localhost:3000"))).status).toBe(200);
    expect((await chatFrame(asNextGivesIt("localhost:3000"))).status).toBe(404);
  });

  it("answers 404 for the mock key when MOCK_API is off", async () => {
    expect((await chatFrame(new Request(`${WIDGET}/frame?key=${MOCK_WIDGET_KEY}`))).status).toBe(404);
  });

  it("is the only path without the framing rule of the application", () => {
    expect(contentSecurityPolicy({ nonce: "n", development: false })).toContain("frame-ancestors 'none'");
  });
});

describe("the script for the page of the company", () => {
  it("starts the button with the frame address, the key and the color of the widget", async () => {
    const answer = await widgetScript(new Request(`${WIDGET}/widget.js?key=${key}`));
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-type")).toContain("text/javascript");
    expect(answer.headers.get("cache-control")).toBe("public, max-age=300");
    const script = await answer.text();
    expect(script).toContain(`ProrabChat.start({"frameUrl":"${WIDGET}/frame","key":"${key}","color":"#0a7d32"})`);
    // Wrapped, so the page gets no global variable.
    expect(script.startsWith("(function(){")).toBe(true);
  });

  it("uses the main color of the wireframes when the widget has none", async () => {
    const plain = await widget(["https://www.example.com"]);
    expect(await (await widgetScript(new Request(`${WIDGET}/widget.js?key=${plain.key}`))).text()).toContain(`"color":"${DEFAULT_COLOR}"`);
  });

  it("starts no button for a widget without allowed websites, because every page would refuse its chat", async () => {
    const answer = await widgetScript(new Request(`${WIDGET}/widget.js?key=${otherKey}`));
    expect(answer.status).toBe(200);
    expect(await answer.text()).not.toContain("ProrabChat");
  });

  it("is an empty script for a key whose chat cannot start, so the page shows no button and no error", async () => {
    const answer = await widgetScript(new Request(`${WIDGET}/widget.js?key=wk_unknownkey`));
    expect(answer.status).toBe(200);
    expect(await answer.text()).not.toContain("ProrabChat");
    expect((await widgetScript(new Request(`${WIDGET}/widget.js`))).status).toBe(200);
  });

  it("is refused on the host of the application", async () => {
    expect((await widgetScript(new Request(`${APP}/widget.js?key=${key}`))).status).toBe(404);
  });

  it("stops for a switched-off widget", async () => {
    const made = await widget(["https://www.example.com"]);
    // No operation of the pilot switches a widget off yet, so the test does it in the table.
    await owner.channelAccount.updateMany({ where: { publicKey: made.key }, data: { active: false } });
    expect(await (await widgetScript(new Request(`${WIDGET}/widget.js?key=${made.key}`))).text()).not.toContain("ProrabChat");
    const frame = await chatFrame(new Request(`${WIDGET}/frame?key=${made.key}`));
    expect(frame.status).toBe(404);
    // Only its own websites may frame the page that tells the button to go away.
    expect(frame.headers.get("content-security-policy")).toBe(framePolicy(["https://www.example.com"]));
    expect(await frame.text()).toContain('data-unavailable="1"');
  });
});
