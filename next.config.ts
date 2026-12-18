import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Argon2id is a native module: Node loads it at run time, the bundler leaves it alone.
  serverExternalPackages: ["@node-rs/argon2"],
  // The image (Dockerfile) skips the type check: `npm run check` checked the same code in CI, and the check alone
  // needs more memory than a small Docker machine has. Every other build checks the types.
  typescript: { ignoreBuildErrors: process.env.BUILD_SKIP_TYPECHECK === "1" },
  // The service worker of the specialist's pages lives at the root but keeps only /t/{slug}/work (MVP-F8).
  async headers() {
    return [{ source: "/work-sw.js", headers: [{ key: "Service-Worker-Allowed", value: "/t/" }, { key: "Cache-Control", value: "no-cache" }] }];
  },
};

export default nextConfig;
