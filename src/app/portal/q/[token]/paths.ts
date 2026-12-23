import { LINK_ANSWER_PATH } from "@/platform/links/paths";

/** The search parameter that carries the reason an answer was refused back to the page, which works without JavaScript. */
export const ERROR_PARAM = "error";
/** The reason of a refusal that has no text of its own. */
export const OTHER_ERROR = "other";

/** The page of a quote link on the company host, as the customer opened it: /q/<token>, with the reason of a refusal. */
export function quoteLinkPath(token: string, error: string | null = null): string {
  const path = `/q/${encodeURIComponent(token)}`;
  return error ? `${path}?${new URLSearchParams({ [ERROR_PARAM]: error })}` : path;
}

/** Where the forms of the page send the answer: /q/<token>/answer on the same host. */
export const quoteAnswerPath = (token: string) => `${quoteLinkPath(token)}/${LINK_ANSWER_PATH}`;

/** The answers of the forms, in the field `answer`. */
export const ANSWERS = { accept: "accept", decline: "decline" } as const;
