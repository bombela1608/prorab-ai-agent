import { AsyncLocalStorage } from "node:async_hooks";
import { errorReporter } from "@/platform/error-reporter";
import { isUuid, newId } from "@/platform/ids";

/** Header of the request id in every answer. See docs/api/README.md#graphql-conventions. */
export const REQUEST_ID_HEADER = "X-Request-Id";

interface RequestScope {
  requestId: string;
}

const scope = new AsyncLocalStorage<RequestScope>();

/** Returns the id of the request that runs now, or undefined outside of a request. */
export function currentRequestId(): string | undefined {
  return scope.getStore()?.requestId;
}

/** Runs the function with a request id, so that log lines and reported errors carry it. */
export function runWithRequestId<T>(requestId: string, run: () => T): T {
  return scope.run({ requestId }, run);
}

/** Media type of an error answer. See "REST conventions" in docs/api/README.md. */
export const PROBLEM_TYPE = "application/problem+json";

/** The answer of a handler that threw: a problem without details, as INTERNAL is in docs/api/README.md. */
const INTERNAL_PROBLEM = { type: "about:blank", title: "Something went wrong.", status: 500, code: "INTERNAL" };

/**
 * Wraps a route handler: gives the request an id and puts it into the header of the answer.
 * An id that the caller sends is used only if it is a UUID, so a log line cannot be forged. A handler that throws is
 * reported and answers 500 with the same header, so the person can still name the reference (#142).
 */
export function withRequestId<Args extends unknown[]>(
  handler: (request: Request, ...args: Args) => Promise<Response> | Response,
): (request: Request, ...args: Args) => Promise<Response> {
  return async (request, ...args) => {
    const sent = request.headers.get(REQUEST_ID_HEADER);
    const requestId = sent && isUuid(sent) ? sent : newId();
    let response: Response;
    try {
      response = await runWithRequestId(requestId, () => handler(request, ...args));
    } catch (error) {
      errorReporter().report(error, { requestId });
      response = new Response(JSON.stringify(INTERNAL_PROBLEM), { status: INTERNAL_PROBLEM.status, headers: { "content-type": PROBLEM_TYPE } });
    }
    const headers = new Headers(response.headers);
    headers.set(REQUEST_ID_HEADER, requestId);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  };
}
