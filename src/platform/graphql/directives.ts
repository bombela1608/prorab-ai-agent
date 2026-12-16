import { DirectiveLocation, GraphQLDirective, GraphQLNonNull, GraphQLString } from "graphql";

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

export const directives = [authDirective, transitionDirective];
