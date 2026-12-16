import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// src/ui/tokens.css is the Tailwind form of docs/ui/tokens.css. The values must stay the same.
function values(file: string): Map<string, string> {
  const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const firstBlock = css.slice(0, css.indexOf("@media"));
  return new Map([...firstBlock.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]));
}

it("has every token of docs/ui/tokens.css with the same value", () => {
  const docs = values("docs/ui/tokens.css");
  const code = values("src/ui/tokens.css");
  const differences = [...docs]
    .filter(([name]) => !name.startsWith("--font-"))
    .filter(([name, value]) => code.get(name) !== value)
    .map(([name, value]) => `${name}: docs ${value}, code ${code.get(name)}`);
  expect(differences).toEqual([]);
});

it("keeps the font families of the docs after the variables of next/font", () => {
  const docs = values("docs/ui/tokens.css");
  const code = values("src/ui/tokens.css");
  for (const name of ["--font-body", "--font-brand"]) {
    expect(code.get(name)).toMatch(/^var\(--font-\w+\), /);
    expect(code.get(name)!.replace(/^var\(--font-\w+\), /, "")).toBe(docs.get(name));
  }
});
