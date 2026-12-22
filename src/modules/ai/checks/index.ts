import { addFacts, factsOf, noFacts, type Facts } from "./facts";

// The checks of an answer (PILOT-B3.4). Prices and times always come from the tools, never from the model: the server
// checks each sentence before it is shown. If a sentence fails, the answer stops there and a person is called.

export { cleanText, hostAllowed } from "./clean";

/** The tools whose results name prices. Passages of documents do not count, so a wrong price in a document is never said (done when 6). */
const PRICE_TOOLS: ReadonlySet<string> = new Set(["find_services", "propose_booking"]);
/** The tool of passages. Without a passage and without any other result an answer has no source. */
const SEARCH_TOOL = "search_knowledge";

/** What the run read: the results of its tools and the messages of the customer. */
export interface AnswerSources {
  toolCalls: { tool: string; result: Record<string, unknown> | null }[];
  customerMessages: string[];
}

/** Why a sentence or an answer cannot be shown. Stored in `ai_run.error` as `check_<kind>`. */
export type CheckProblem = { kind: "amount" | "time" | "date"; words: string } | { kind: "language" } | { kind: "no_source" } | { kind: "empty" };

export interface AnswerCheck {
  /** Null if the sentence may be shown. */
  sentence(text: string): CheckProblem | null;
  /** Null if the answer may be given at all. */
  answer(): CheckProblem | null;
}

/** Letters of a script that is not Latin: an answer in English or Spanish has none (PILOT-B3). */
const OTHER_SCRIPT = /(?!\p{Script=Latin})\p{L}/u;

/** The checks of the answer of one run. Cost: in memory, no query. */
export function checkAnswer(sources: AnswerSources): AnswerCheck {
  const prices: Facts = noFacts();
  const timesAndDates: Facts = noFacts();
  for (const call of sources.toolCalls) {
    if (!call.result) continue;
    const text = JSON.stringify(call.result);
    if (PRICE_TOOLS.has(call.tool)) addFacts(prices, text);
    addFacts(timesAndDates, text);
  }
  for (const message of sources.customerMessages) addFacts(timesAndDates, message);

  return {
    sentence(text) {
      if (OTHER_SCRIPT.test(text)) return { kind: "language" };
      const found = factsOf(text);
      for (const [key, words] of found.amounts) if (!prices.amounts.has(key)) return { kind: "amount", words };
      for (const [key, words] of found.times) if (!timesAndDates.times.has(key)) return { kind: "time", words };
      for (const [key, words] of found.dates) if (!timesAndDates.dates.has(key)) return { kind: "date", words };
      return null;
    },
    answer() {
      // The model looked for a source and found none: it hands over and does not guess.
      const searched = sources.toolCalls.some((call) => call.tool === SEARCH_TOOL);
      const found = sources.toolCalls.some((call) => call.result !== null && hasContent(call.result));
      return searched && !found ? { kind: "no_source" } : null;
    },
  };
}

/** Does a result hold anything: a passage, a service, a time? */
function hasContent(result: Record<string, unknown>): boolean {
  return Object.values(result).some((value) => (Array.isArray(value) ? value.length > 0 : false));
}
