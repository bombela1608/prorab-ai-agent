import { specifiedDirectives } from "graphql";
import { authDirective, transitionDirective } from "../directives";
import { builder } from "./builder";
import "./types";

/** The portal schema, built from code. It has no @confirm: customers confirm nothing (docs/api/graphql/portal.graphql). */
export const portalSchema = builder.toSchema({ directives: [...specifiedDirectives, authDirective, transitionDirective] });
