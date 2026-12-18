import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Argon2id is a native module: Node loads it at run time, the bundler leaves it alone.
  serverExternalPackages: ["@node-rs/argon2"],
  // No page uses next/image: pictures come from file store links. Without the optimizer, /_next/image takes no outside URL.
  images: { unoptimized: true },
  // The service worker of the specialist's pages lives at the root but keeps only /t/{slug}/work (MVP-F8).
  async headers() {
    return [{ source: "/work-sw.js", headers: [{ key: "Service-Worker-Allowed", value: "/t/" }, { key: "Cache-Control", value: "no-cache" }] }];
  },
};

export default nextConfig;
