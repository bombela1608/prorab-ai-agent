import localFont from "next/font/local";

// The fonts come from the packages @fontsource/poppins and @fontsource/baloo-2, with their exact versions in the lock
// file, so neither the build nor the pages reach Google (#37). Latin only, the weights that the tokens use. The app
// (src/app/layout.tsx) and Storybook (.storybook/preview.tsx) use them.
// next/font reads these arguments at build time, so every path is written out.

export const poppins = localFont({
  variable: "--font-poppins",
  src: [
    { path: "../../node_modules/@fontsource/poppins/files/poppins-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../node_modules/@fontsource/poppins/files/poppins-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../../node_modules/@fontsource/poppins/files/poppins-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "../../node_modules/@fontsource/poppins/files/poppins-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
});

export const baloo = localFont({
  variable: "--font-baloo",
  src: [
    { path: "../../node_modules/@fontsource/baloo-2/files/baloo-2-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "../../node_modules/@fontsource/baloo-2/files/baloo-2-latin-700-normal.woff2", weight: "700", style: "normal" },
    { path: "../../node_modules/@fontsource/baloo-2/files/baloo-2-latin-800-normal.woff2", weight: "800", style: "normal" },
  ],
});
