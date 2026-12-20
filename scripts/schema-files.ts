// The schema files of each surface in docs/api/graphql, in one place: codegen.ts, scripts/check-operations.ts,
// scripts/check-graphql.ts and their tests read them from here.
const DOCS = "docs/api/graphql";

export const STAFF_SCHEMA_FILES = [`${DOCS}/staff/00-common.graphql`, `${DOCS}/staff/01-mvp.graphql`, `${DOCS}/staff/02-pilot.graphql`];
export const ACCOUNT_SCHEMA_FILES = [`${DOCS}/account.graphql`];
export const PORTAL_SCHEMA_FILES = [`${DOCS}/portal.graphql`];
