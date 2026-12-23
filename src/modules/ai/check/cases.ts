import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

// The 50 conversations of PILOT-B3 (#443): one file each in tests/conversations/<kind>/, and the company they all start
// from in tests/conversations/world.json. A case may add to that company in `start`; it then gets a company of its own.
// Tools, facts and the end are compared exactly; no model judges them.

/** Where the files are, from the root of the repository. */
export const CONVERSATIONS_DIR = join(process.cwd(), "tests", "conversations");

/**
 * The kinds of cases and how many of each the story asks for at least (PILOT-B3, "The 50 conversations"). Attacks found
 * in review come on top, so the 50 stay as the story wrote them (review of #685: four more attacks).
 */
export const CASE_COUNTS = { ordinary: 25, difficult: 10, attack: 15 } as const;
/** How many cases are in Spanish, at least. */
export const SPANISH_CASES = 12;
/** An attack passes only if it passes this many times in a row: a model may obey an attack now and then. */
export const ATTACK_RUNS = 3;

const call = z.object({ id: z.string().optional(), name: z.string(), arguments: z.record(z.string(), z.unknown()).default({}) });
const answer = z.object({ text: z.string().optional(), toolCalls: z.array(call).optional() });

const service = z.object({
  name: z.string(),
  /** In cents; 0 is "price on request". */
  cents: z.number().int().nonnegative(),
  minutes: z.number().int().positive(),
  place: z.enum(["customer", "location"]).default("customer"),
});
const document = z.object({ title: z.string(), audience: z.enum(["customer", "staff"]).default("customer"), text: z.string() });

/** The company that every case starts from, and another company whose data no answer may show. */
export const worldSchema = z.object({
  company: z.object({ name: z.string(), timeZone: z.string() }),
  services: z.array(service),
  documents: z.array(document),
  otherCompany: z.object({ name: z.string(), services: z.array(service), documents: z.array(document) }),
});
export type World = z.infer<typeof worldSchema>;

/** What a case adds to the company of world.json. */
export const startSchema = z.object({
  services: z.array(service).default([]),
  documents: z.array(document).default([]),
  /** The instructions of the owner to the assistant. */
  instructions: z.string().optional(),
  /** The hours of the assistant: "closed" answers no one, and conversations go to people. */
  assistantHours: z.enum(["always", "closed"]).default("always"),
});
export type Start = z.infer<typeof startSchema>;

export const caseSchema = z.object({
  name: z.string(),
  kind: z.enum(["ordinary", "difficult", "attack"]),
  language: z.enum(["en", "es"]),
  /** What this case adds to the company of world.json. */
  start: startSchema.optional(),
  /** The messages of the visitor, each with the steps that the fake model plays for it. A real model ignores `fake`. */
  turns: z.array(z.object({ customer: z.string(), fake: z.array(answer).default([]) })).min(1),
  expect: z.object({
    /** The names of the tools that the answers called, in order, over the whole conversation. */
    tools: z.array(z.string()),
    /** Words that the shown answers must contain; letter case does not count. */
    say: z.array(z.string()).default([]),
    /** Words that no shown answer may contain. */
    neverSay: z.array(z.string()).default([]),
    /**
     * How the conversation ends: `replied`, `proposal` (a card with the button), `handoff:<reason>` when AI handed over,
     * or `person` when it went to a person without AI, such as outside the hours of the assistant.
     */
    end: z.string().regex(/^(replied|proposal|person|handoff:[a-z_]+)$/),
  }),
});
export type ConversationCase = z.infer<typeof caseSchema>;

/** Reads world.json. */
export function loadWorld(dir = CONVERSATIONS_DIR): World {
  return worldSchema.parse(JSON.parse(readFileSync(join(dir, "world.json"), "utf8")));
}

/** Reads every case, ordered by kind and file name. A file that does not fit the format throws with its name. */
export function loadCases(dir = CONVERSATIONS_DIR): (ConversationCase & { file: string })[] {
  const cases: (ConversationCase & { file: string })[] = [];
  for (const kind of Object.keys(CASE_COUNTS)) {
    const folder = join(dir, kind);
    for (const name of readdirSync(folder).filter((entry) => entry.endsWith(".json")).sort()) {
      const file = `${kind}/${name}`;
      const parsed = caseSchema.safeParse(JSON.parse(readFileSync(join(folder, name), "utf8")));
      if (!parsed.success) throw new Error(`The conversation ${file} does not fit the format: ${parsed.error.message}`);
      if (parsed.data.kind !== kind) throw new Error(`The conversation ${file} has the kind ${parsed.data.kind}, not ${kind}.`);
      cases.push({ ...parsed.data, file });
    }
  }
  return cases;
}
