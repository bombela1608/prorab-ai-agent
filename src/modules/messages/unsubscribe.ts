import { documentBranding } from "@/modules/branding/documents";
import { executeCommand } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import { companySlugOfHost, requestHost } from "@/platform/hosts";
import { newId } from "@/platform/ids";
import { openLink } from "@/platform/links";
import { withTenant } from "@/platform/tenancy";
import { t } from "@/ui/messages";
import { UNSUBSCRIBE_ACCESS, unsubscribeReminders } from "./consent";

// `/unsubscribe/{token}` on the host of a company (PILOT-B8). Opening the page changes nothing: a mail program or a
// scanner of links may open it. The button posts to the same address, and so does the button of a mail program with
// List-Unsubscribe-Post. Both take back the reminders by email of the customer of the link.

const NOT_FOUND = 404;

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** A plain page without scripts or styles of its own, so the policy of the pages needs nothing for it. */
function page(title: string, body: string, status = 200): Response {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title></head><body><main><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

const notFound = () => page(t("unsubscribe.notFoundTitle"), `<p>${escapeHtml(t("unsubscribe.notFound"))}</p>`, NOT_FOUND);

/** The company and customer of a link on this host, with the name of the company, or null: answered as "not found". */
async function linkOf(request: Request, token: string, now: Date) {
  const slug = companySlugOfHost(requestHost(request));
  if (!slug) return null;
  const link = await openLink(slug, "unsubscribe", token, now);
  if (!link) return null;
  const company = await withTenant(link.tenantId, async (tx) => (await documentBranding(tx, link.tenantId)).name);
  return { ...link, company };
}

/** `GET /unsubscribe/{token}`: the page with the button. It changes nothing. */
export async function unsubscribePage(request: Request, token: string, now: Date = new Date()): Promise<Response> {
  const link = await linkOf(request, token, now);
  if (!link) return notFound();
  const title = t("unsubscribe.title", { company: link.company });
  return page(title, `<p>${escapeHtml(t("unsubscribe.text", { company: link.company }))}</p><form method="post"><button type="submit">${escapeHtml(t("unsubscribe.button"))}</button></form>`);
}

/**
 * `POST /unsubscribe/{token}`, from the button of the page or of a mail program: stores a withdrawn consent for
 * reminders by email. Cost: the read of the link (company and customer), the command with one read and one insert.
 */
export async function unsubscribe(request: Request, token: string, now: Date = new Date()): Promise<Response> {
  const link = await linkOf(request, token, now);
  if (!link) return notFound();
  const context: RequestContext = { tenantId: link.tenantId, actor: { type: "customer", id: link.recordId }, requestId: newId(), now, can: (permission) => permission === UNSUBSCRIBE_ACCESS };
  const result = await executeCommand(unsubscribeReminders, context, { customerId: link.recordId }, { idempotencyKey: newId() });
  if (!result.ok) throw new Error(`Unsubscribe was refused: ${result.errors.map((error) => error.code).join(", ")}`);
  return page(t("unsubscribe.doneTitle"), `<p>${escapeHtml(t("unsubscribe.done", { company: link.company }))}</p>`);
}
