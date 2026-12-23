import type { NextConfig } from "next";
import { ACCOUNT_PATHS } from "./src/app/account/addresses";
import { LINK_PAGES_SOURCE, LINK_REFERRER_POLICY, SIGN_IN_PAGES_SOURCE } from "./src/platform/links/paths";
import { securityHeaders } from "./src/platform/pages/security-headers";

/**
 * Every path but the chat page, for the headers that all answers carry. /frame sends its own Content-Security-Policy,
 * whose frame-ancestors name the websites of the widget (src/modules/conversations/frame.ts). No Content-Security-Policy
 * here: src/proxy.ts gives every page one with a new nonce for each request (#50).
 */
const ALL_PATHS_BUT_FRAME = "/:path((?!frame$).*)";

const nextConfig: NextConfig = {
  // Argon2id is a native module: Node loads it at run time, the bundler leaves it alone.
  serverExternalPackages: ["@node-rs/argon2"],
  // No page uses next/image: pictures come from file store links. Without the optimizer, /_next/image takes no outside URL.
  images: { unoptimized: true },
  poweredByHeader: false,
  // next dev 16.5 holds hydration until its React debug channel connects to the server. Without a connection it never
  // does, and the kept specialist pages (MVP-F8) stay without JavaScript. A production build has no debug channel.
  // agentUpgrade: next dev and next build of 16.5 add a block of upgrade reminders to AGENTS.md, and AGENTS.md
  // changes only when the owner asks (#65).
  experimental: { reactDebugChannel: false, agentUpgrade: false },
  // The image (Dockerfile) skips the type check: `npm run check` checked the same code in CI, and the check alone
  // needs more memory than a small Docker machine has. Every other build checks the types.
  typescript: { ignoreBuildErrors: process.env.BUILD_SKIP_TYPECHECK === "1" },
  // The app has no home page of its own: the website is prorabagent.com. Sign-in sends a signed-in person on to their
  // companies at once. Not permanent, so browsers ask again if the root ever gets a page.
  async redirects() {
    return [{ source: "/", destination: ACCOUNT_PATHS.signIn, permanent: false }];
  },
  async headers() {
    return [
      { source: ALL_PATHS_BUT_FRAME, headers: securityHeaders() },
      // Link pages send no Referer, so their token never reaches another site (PILOT-B4). Later rules win.
      { source: LINK_PAGES_SOURCE, headers: [{ key: "Referrer-Policy", value: LINK_REFERRER_POLICY }] },
      // The sign-in page of the portal neither, though its token is in the fragment (PILOT-B7, review of #662).
      { source: SIGN_IN_PAGES_SOURCE, headers: [{ key: "Referrer-Policy", value: LINK_REFERRER_POLICY }] },
      // The service worker of the specialist's pages lives at the root but keeps only /t/{slug}/work (MVP-F8).
      { source: "/work-sw.js", headers: [{ key: "Service-Worker-Allowed", value: "/t/" }, { key: "Cache-Control", value: "no-cache" }] },
    ];
  },
};

export default nextConfig;
