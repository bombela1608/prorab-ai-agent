import { DirectiveLocation, GraphQLDirective, GraphQLNonNull, GraphQLString, specifiedDirectives } from "graphql";

/** `@auth`: the permission an operation needs. See docs/api/README.md#graphql-conventions. */
export const authDirective = new GraphQLDirective({
  name: "auth",
  description: "Permission the caller needs. Own and location scopes are applied to the result.",
  locations: [DirectiveLocation.FIELD_DEFINITION],
  args: { permission: { type: new GraphQLNonNull(GraphQLString) } },
});

/** `@transition`: the workflow event that a mutation sends. See docs/state-machines.md. */
export const transitionDirective = new GraphQLDirective({
  name: "transition",
  description: "Event sent to a workflow defined in state-machines.md.",
  locations: [DirectiveLocation.FIELD_DEFINITION],
  args: {
    machine: { type: new GraphQLNonNull(GraphQLString) },
    event: { type: new GraphQLNonNull(GraphQLString) },
  },
});

/**
 * `@confirm`: the operation needs a confirmation of identity within the last 10 minutes. It is declared now so the
 * schema matches docs/api/graphql; the check comes with v1.0 (docs/milestones/v1.0/backend.md).
 */
export const confirmDirective = new GraphQLDirective({
  name: "confirm",
  description:
    "The operation needs a confirmation of identity within the last 10 minutes, from v1.0 on. Without it, FORBIDDEN with confirm_identity. when names the condition if not every call needs it.",
  locations: [DirectiveLocation.FIELD_DEFINITION],
  args: { when: { type: GraphQLString } },
});

/**
 * The directives of both schemas: the standard ones of graphql (`@include`, `@skip`, `@deprecated`, `@specifiedBy`,
 * which a schema built from SDL has by itself, as in scripts/check-operations.ts) and ours.
 */
export const directives = [...specifiedDirectives, authDirective, transitionDirective, confirmDirective];
