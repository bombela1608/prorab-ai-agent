// The company of an address `/t/{slug}/...`. One parser for the staff endpoint, its sign-in and the mock API (#142).

/** The slug of an address `/t/{slug}/...`, or null for another address or a slug that is not valid percent-encoding. */
export function slugOfAddress(url: string): string | null {
  const [, first, slug] = new URL(url).pathname.split("/");
  if (first !== "t" || !slug) return null;
  try {
    return decodeURIComponent(slug);
  } catch {
    return null;
  }
}
