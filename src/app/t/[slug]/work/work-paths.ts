/** The page of one visit of a specialist. */
export const workVisitHref = (slug: string, id: string) => `/t/${encodeURIComponent(slug)}/work/${encodeURIComponent(id)}`;
/** The list of a specialist's visits. */
export const workHref = (slug: string) => `/t/${encodeURIComponent(slug)}/work`;
