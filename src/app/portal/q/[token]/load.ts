import { cache } from "react";
import { PortalQuoteDocument } from "@/generated/graphql/portal";
import { runPortalOperation } from "@/platform/pages/portal";

// The company and the quote of a link, read once per page load: the title and the page share them, so the first
// opening is stored and counted once.

export const loadQuotePage = cache((token: string) => runPortalOperation(PortalQuoteDocument, { token }));

export type QuotePageData = Awaited<ReturnType<typeof loadQuotePage>>;
export type PortalQuote = NonNullable<QuotePageData["quoteByToken"]>;

/** The paths of the page of a quote on the host of its company, as the customer sees them (src/proxy.ts). */
export const quotePath = (token: string) => `/q/${encodeURIComponent(token)}`;
export const acceptPath = (token: string) => `${quotePath(token)}/accept`;
export const declinePath = (token: string) => `${quotePath(token)}/decline`;

/** The forms of the page, named in the address after a refused answer, so the page shows the reason at that form. */
export const ANSWER_FORMS = ["accept", "decline"] as const;
export type AnswerForm = (typeof ANSWER_FORMS)[number];
/** The names of the query of the address after a refused answer. */
export const REFUSED_PARAM = "refused";
export const FORM_PARAM = "form";
/** The name of the hidden field with the key of an answer, so a second click changes nothing (Idempotency-Key). */
export const KEY_FIELD = "key";
/** The fields of the accept and decline forms. */
export const SIGNED_NAME_FIELD = "signedName";
export const REASON_FIELD = "reason";
