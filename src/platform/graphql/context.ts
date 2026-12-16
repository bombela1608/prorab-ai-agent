import type { RequestContext } from "@/platform/context";

/** What every resolver gets. */
export interface GraphQLContext {
  requestId: string;
  request: Request;
  /** The signed-in person, or null. Until MVP-B4 nobody signs in over HTTP. */
  session: RequestContext | null;
  /** The company of the address, or null if it is unknown. Undefined for addresses without a company. */
  companyId?: string | null;
  /** The Idempotency-Key header, needed by every mutation. */
  idempotencyKey: string | null;
}
