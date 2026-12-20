// The errors of a refused check of a Form, and those of them that no input of the form shows (#378).

/** One refused value: its path in the values, such as `address.country`, and its message. */
export interface LeafError {
  name: string;
  message: string;
}

const isError = (node: object): node is { message: string } => typeof (node as { message?: unknown }).message === "string";

/** Each refused value of the errors of react-hook-form, depth first, in the order of the values. */
export function leafErrors(errors: unknown, prefix = ""): LeafError[] {
  if (!errors || typeof errors !== "object") return [];
  if (isError(errors)) return [{ name: prefix, message: errors.message }];
  return Object.entries(errors).flatMap(([key, child]) => (key === "ref" ? [] : leafErrors(child, prefix ? `${prefix}.${key}` : key)));
}

/**
 * The texts of the errors that no input of the form shows, such as a stored value the form has no field for. Each
 * starts with the label of its nearest named group, such as "Opening hours: …", when there is one.
 */
export function errorsWithoutInput(errors: unknown, hasInput: (name: string) => boolean, labels: ReadonlyMap<string, string>): string[] {
  return leafErrors(errors)
    .filter((error) => !hasInput(error.name))
    .map((error) => {
      const parts = error.name.split(".");
      for (let length = parts.length; length > 0; length -= 1) {
        const label = labels.get(parts.slice(0, length).join("."));
        if (label) return `${label}: ${error.message}`;
      }
      return error.message;
    });
}
