/**
 * Operations that use the real server although MOCK_API=1. Names are root fields of the staff schema, such as `locations`.
 * Each integration story moves its operations here. When the list holds every MVP operation, the mock stays only for
 * Storybook and tests. See docs/milestones/mvp/integration.md#mvp-i1-one-contract.
 */
export const REAL_OPERATIONS: readonly string[] = [];
