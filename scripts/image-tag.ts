// The name of an image in the repository: the first characters of its commit. One home for `npm run release`.

/** Characters of the commit that name its image (`git rev-parse --short=12`). */
export const IMAGE_TAG_LENGTH = 12;

const COMMIT = /^[0-9a-f]+$/;

/**
 * The image tag of a commit given for going back: a full SHA, as GitHub shows it, or its first IMAGE_TAG_LENGTH
 * characters or more. Null for anything shorter or not a commit, so the release asks again instead of guessing.
 */
export function imageTagOf(commit: string | undefined): string | null {
  const given = (commit ?? "").trim().toLowerCase();
  return COMMIT.test(given) && given.length >= IMAGE_TAG_LENGTH ? given.slice(0, IMAGE_TAG_LENGTH) : null;
}
