import { fileURLToPath } from "node:url";
import { defineConfig, type UserConfig } from "vite";

// The build of the chat widget (PILOT-F1). `WIDGET_PART=loader` builds the button script into widget/dist/loader.js,
// which the server sends as /widget.js. Otherwise it builds the chat page into public/chat, which /frame loads.
// The components use the React API; here they get Preact through preact/compat, which is much smaller.

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

const preact = [
  { find: /^react\/jsx-(dev-)?runtime$/, replacement: "preact/compat/jsx-runtime" },
  { find: /^react-dom\/client$/, replacement: "preact/compat/client" },
  { find: /^react(-dom)?$/, replacement: "preact/compat" },
];

/** The address under which Next.js serves public/chat. */
export const CHAT_ASSETS = "/chat/";

export default defineConfig((): UserConfig =>
  process.env.WIDGET_PART === "loader"
    ? {
        // Nothing of public/ belongs in the widget.
        publicDir: false,
        build: {
          outDir: here("./dist"),
          emptyOutDir: true,
          target: "es2019",
          lib: { entry: here("./loader.ts"), formats: ["iife" as const], name: "ProrabChat", fileName: () => "loader.js" },
        },
      }
    : {
        base: CHAT_ASSETS,
        publicDir: false,
        resolve: { alias: preact },
        esbuild: { jsx: "automatic", jsxImportSource: "react" },
        build: {
          outDir: here("../public/chat"),
          emptyOutDir: true,
          target: "es2020",
          manifest: true,
          rollupOptions: { input: here("./frame/main.tsx") },
        },
      },
);
