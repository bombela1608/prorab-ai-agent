import { portalGraphQL } from "@/platform/graphql/endpoints";

// The portal endpoint `{slug}.<platform>/graphql` (PILOT-B4). src/proxy.ts rewrites /graphql of a company host here
// and answers this path on any other address with 404. Only POST, so the token of a link never stands in an address.
export { portalGraphQL as POST };
