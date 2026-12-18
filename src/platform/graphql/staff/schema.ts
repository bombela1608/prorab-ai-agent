import { directives } from "../directives";
import { builder } from "./builder";
import "./types";
import "./pilot";

/** The staff schema, built from code. */
export const staffSchema = builder.toSchema({ directives });
