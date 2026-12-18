// Names that the CDK app (infra/app.ts) and `npm run release` (scripts/release.ts) both need.

/** One environment in the MVP, in this region (MVP-I5, decided). */
export const REGION = "us-east-1";
/** The stack that must exist first: the zone, its records, the email domain and the image repository. */
export const BASE_STACK = "ProrabBase";
/** The stack of the application, the worker, the database, the files and the alarms. */
export const MAIN_STACK = "Prorab";
/** The access of the release workflow of GitHub to AWS; deployed by hand, never by a release (infra/github.ts). */
export const GITHUB_STACK = "ProrabGitHub";
