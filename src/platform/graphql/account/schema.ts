import { directives } from "../directives";
import { builder } from "./builder";
import "./types";

/** The account schema, built from code. */
export const accountSchema = builder.toSchema({ directives });
