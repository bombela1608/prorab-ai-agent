import type { NextConfig } from "next";
import { fileStoreOrigin } from "./src/platform/config";
import { securityHeaders } from "./src/platform/pages/security-headers";

/**
 * Every path but the chat page, for the headers that all answers carry. /frame sends its own Content-Security-Policy,
 * whose frame-ancestors name the websites of the widget (src/modules/conversations/frame.ts).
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
  experimental: { reactDebugChannel: false },
  // The image (Dockerfile) skips the type check: `npm run check` checked the same code in CI, and the check alone
  // needs more memory than a small Docker machine has. Every other build checks the types.
  typescript: { ignoreBuildErrors: process.env.BUILD_SKIP_TYPECHECK === "1" },
  async headers() {
    return [
      // The build writes these headers into its output, so the FILES_* settings of the build decide the file store origin.
      {
        source: ALL_PATHS_BUT_FRAME,
        headers: securityHeaders({ fileStoreOrigin: fileStoreOrigin(), development: process.env.NODE_ENV === "development" }),
      },
      // The service worker of the specialist's pages lives at the root but keeps only /t/{slug}/work (MVP-F8).
      { source: "/work-sw.js", headers: [{ key: "Service-Worker-Allowed", value: "/t/" }, { key: "Cache-Control", value: "no-cache" }] },
    ];
  },
};

export default nextConfig;
