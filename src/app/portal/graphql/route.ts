import { portalGraphQL } from "@/platform/graphql/endpoints";

// The portal endpoint `{slug}.<platform>/graphql` (PILOT-B4). src/proxy.ts rewrites /graphql of a company host here
// and answers this path on any other address with 404.
export { portalGraphQL as GET, portalGraphQL as POST };
