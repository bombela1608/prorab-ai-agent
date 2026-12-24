import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

// The answers of the fake language model in the worker of the integration project (PILOT-I1). The worker starts with
// AI_MODEL=fake:written and AI_FAKE_ANSWERS_FILE set to this file (playwright.config.ts), and each call of the model
// takes the first answer of the file. A spec writes the answers of the next turn before the visitor writes.

/** In test-results, which git ignores and each run starts empty. */
export const AI_ANSWERS_FILE = resolve("test-results/ai-answers.json");

/** A call of a tool, as the model gives it. */
export interface WrittenCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

/** One answer of the model: text, calls of tools, or both. */
export interface WrittenAnswer {
  text?: string;
  toolCalls?: WrittenCall[];
}

let calls = 0;
/** A call of a tool with an id of its own. */
export const call = (name: string, args: Record<string, unknown> = {}): WrittenCall => ({ id: `call-${Date.now()}-${++calls}`, name, arguments: args });

/** Replaces the answers that the model gives next. Renamed into place, so the worker never reads half a file. */
export function writeAnswers(...answers: WrittenAnswer[]): void {
  mkdirSync(dirname(AI_ANSWERS_FILE), { recursive: true });
  writeFileSync(`${AI_ANSWERS_FILE}.new`, JSON.stringify(answers));
  renameSync(`${AI_ANSWERS_FILE}.new`, AI_ANSWERS_FILE);
}
