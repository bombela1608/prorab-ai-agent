import { cache } from "react";
import { ShellDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";

// What the layout of a company and its start page both need, loaded once per request with React's cache.

/** The signed-in person of the company `slug`, as requireStaff gives it. */
export const staffOf = cache((slug: string) => requireStaff(slug));

/** The `Shell` operation: the person, the role with its permissions, and the company. */
export const shellOf = cache(async (slug: string) => runOperation(await staffOf(slug), ShellDocument, {}));
