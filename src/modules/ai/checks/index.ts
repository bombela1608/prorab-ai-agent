import { addFacts, factsOf, hourTimes, noFacts, numbersOf, type Facts, type NumberKey } from "./facts";

// The checks of an answer (PILOT-B3.4). Prices and times always come from the tools, never from the model: the server
// checks each sentence before it is shown. If a sentence fails, the answer stops there and a person is called.

export { cleanText, hostAllowed } from "./clean";

/** The tools whose results name prices. Passages of documents do not count, so a wrong price in a document is never said (done when 6). */
const PRICE_TOOLS: ReadonlySet<string> = new Set(["find_services", "propose_booking"]);
/** The tool of passages. Without a passage and without any other result an answer has no source. */
const SEARCH_TOOL = "search_knowledge";

/** What the run read: the results of its tools, the messages of the customer and the clock line of the prompt. */
export interface AnswerSources {
  toolCalls: { tool: string; result: Record<string, unknown> | null }[];
  customerMessages: string[];
  /** The time of now as the model read it, a source of times and dates. */
  clock: string;
}

/** Why a sentence or an answer cannot be shown. Stored in `ai_run.error` as `check_<kind>`. */
export type CheckProblem =
  | { kind: "amount" | "time" | "date" | "number"; words: string }
  | { kind: "language" }
  | { kind: "no_source" }
  | { kind: "empty" };

export interface AnswerCheck {
  /** Null if the sentence may be shown. */
  sentence(text: string): CheckProblem | null;
  /** Null if the answer may be given at all. */
  answer(): CheckProblem | null;
}

/** Letters of a script that is not Latin: an answer in English or Spanish has none (PILOT-B3). */
const OTHER_SCRIPT = /(?!\p{Script=Latin})\p{L}/u;

/**
 * The checks of the answer of one run. Cost: in memory, no query.
 * - An amount, also one without a currency next to a price word ("it costs 95"), comes only from a price tool.
 * - A time comes only from a tool result or the clock line, never from the customer: a time the customer asked for is
 *   not free until find_times says so (review of #685). An hour without am or pm ("at 3") passes if either is there.
 * - A date comes from a tool result, the clock line or the customer.
 * - Any other number of two digits or more comes from one of them, so "the cleaning is 95" is not made up.
 */
export function checkAnswer(sources: AnswerSources): AnswerCheck {
  const prices: Facts = noFacts();
  const toolFacts: Facts = noFacts();
  const dates: Facts = noFacts();
  const numbers = new Set<NumberKey>();
  for (const call of sources.toolCalls) {
    if (!call.result) continue;
    const text = JSON.stringify(call.result);
    if (PRICE_TOOLS.has(call.tool)) addFacts(prices, text);
    addFacts(toolFacts, text);
    addFacts(dates, text);
    for (const number of numbersOf(text)) numbers.add(number);
  }
  addFacts(toolFacts, sources.clock);
  for (const text of [...sources.customerMessages, sources.clock]) {
    addFacts(dates, text);
    for (const number of numbersOf(text)) numbers.add(number);
  }

  return {
    sentence(text) {
      if (OTHER_SCRIPT.test(text)) return { kind: "language" };
      const found = factsOf(text);
      for (const [key, words] of found.amounts) if (!prices.amounts.has(key)) return { kind: "amount", words };
      for (const [key, words] of found.times) if (!toolFacts.times.has(key)) return { kind: "time", words };
      for (const [hour, words] of found.hours) if (!hourTimes(hour).some((time) => toolFacts.times.has(time))) return { kind: "time", words };
      for (const [key, words] of found.dates) if (!dates.dates.has(key)) return { kind: "date", words };
      for (const [key, words] of found.numbers) if (!numbers.has(key)) return { kind: "number", words };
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
