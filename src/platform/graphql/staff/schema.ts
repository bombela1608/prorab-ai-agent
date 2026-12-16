import { directives } from "../directives";
import { builder } from "./builder";
import "./types";

/** The staff schema, built from code. */
export const staffSchema = builder.toSchema({ directives });
