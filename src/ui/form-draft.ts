import type { FieldValues } from "react-hook-form";

/** The values kept as a draft before sign-in: without the values of password inputs, which never go into storage (#172). */
export function draftValues(values: FieldValues, secretNames: readonly string[]): FieldValues {
  const draft = structuredClone(values);
  for (const name of secretNames) {
    const path = name.split(".");
    const last = path.pop()!;
    const parent = path.reduce<unknown>((node, part) => (node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined), draft);
    if (parent && typeof parent === "object") delete (parent as Record<string, unknown>)[last];
  }
  return draft;
}
