import localFont from "next/font/local";

// The font comes from the package @fontsource/manrope, with its exact version in the lock file, so neither the build
// nor the pages reach Google (#37). Manrope is the font of the website. Latin only, the weights that the tokens use.
// The app (src/app/layout.tsx) and Storybook (.storybook/preview.tsx) use it.
// next/font reads these arguments at build time, so every path is written out.

export const manrope = localFont({
  variable: "--font-manrope",
  src: [
    { path: "../../node_modules/@fontsource/manrope/files/manrope-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../node_modules/@fontsource/manrope/files/manrope-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../../node_modules/@fontsource/manrope/files/manrope-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "../../node_modules/@fontsource/manrope/files/manrope-latin-700-normal.woff2", weight: "700", style: "normal" },
    { path: "../../node_modules/@fontsource/manrope/files/manrope-latin-800-normal.woff2", weight: "800", style: "normal" },
  ],
});
