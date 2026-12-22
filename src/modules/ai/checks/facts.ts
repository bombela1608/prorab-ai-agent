// Amounts of money, times and dates in a text, in a form that compares across ways of writing: "$120", "120.00 USD"
// and "120 dólares" are the same amount; "11:00", "11 am" and "11 a.m." the same time; "2027-01-05", "January 5" and
// "5 de enero" the same date. English and Spanish, as the answers (PILOT-B3).

/** Cents of an amount, as a string, so 120 and 120.00 compare equal. */
export type AmountKey = string;
/** Minutes after midnight of a time of day. */
export type TimeKey = number;
/** Month and day, as "01-05". The year is left out: an answer says "January 5" without it. */
export type DateKey = string;

const MONTHS: Record<string, number> = {
  january: 1, jan: 1, enero: 1, ene: 1,
  february: 2, feb: 2, febrero: 2,
  march: 3, mar: 3, marzo: 3,
  april: 4, apr: 4, abril: 4, abr: 4,
  may: 5, mayo: 5,
  june: 6, jun: 6, junio: 6,
  july: 7, jul: 7, julio: 7,
  august: 8, aug: 8, agosto: 8, ago: 8,
  september: 9, sep: 9, sept: 9, septiembre: 9, setiembre: 9,
  october: 10, oct: 10, octubre: 10,
  november: 11, nov: 11, noviembre: 11,
  december: 12, dec: 12, diciembre: 12, dic: 12,
};
const MONTH = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");

const NUMBER = String.raw`\d{1,3}(?:[,\s]\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?`;
const CURRENCY_SIGN = String.raw`(?:US\$|USD\s?|\$|€|£|EUR\s?)`;
const CURRENCY_WORD = String.raw`(?:USD|EUR|GBP|dollars?|d[oó]lares|euros?|pounds?|bucks)`;
const AMOUNT_BEFORE = new RegExp(String.raw`${CURRENCY_SIGN}\s?(${NUMBER})`, "gi");
const AMOUNT_AFTER = new RegExp(String.raw`\b(${NUMBER})\s?${CURRENCY_WORD}\b`, "gi");
const AMOUNT_SIGN_AFTER = new RegExp(String.raw`\b(${NUMBER})\s?(?:€|\$)`, "g");

const MERIDIEM = String.raw`(a\.?\s?m\.?|p\.?\s?m\.?)`;
const CLOCK = new RegExp(String.raw`\b([01]?\d|2[0-3])[:.h]([0-5]\d)\b\s*(?:${MERIDIEM}(?![a-z]))?`, "gi");
const HOUR_ONLY = new RegExp(String.raw`\b(1[0-2]|0?[1-9])\s*${MERIDIEM}(?![a-z])`, "gi");

const ISO_DATE = /\b\d{4}-(\d{2})-(\d{2})\b/g;
const MONTH_DAY = new RegExp(String.raw`\b(${MONTH})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b`, "gi");
const DAY_MONTH = new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:de\s+|of\s+)?(${MONTH})\b`, "gi");
const SLASH_DATE = /\b(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?\b/g;

const MINUTES_PER_HOUR = 60;
/** The words of a time without the end of the sentence: "4 pm." is "4 pm", "4 p.m." stays. */
const wordsOf = (whole: string) => whole.trim().replace(/(\b[ap]m)\.$/i, "$1");
const NOON = 12;
const CENTS = 100;

function amountKey(number: string): AmountKey {
  const plain = number.replace(/[,\s]/g, "");
  return String(Math.round(Number(plain) * CENTS));
}

function timeKey(hour: number, minute: number, meridiem: string | undefined): TimeKey {
  let hours = hour;
  if (meridiem) {
    const pm = meridiem.toLowerCase().startsWith("p");
    if (pm && hours < NOON) hours += NOON;
    if (!pm && hours === NOON) hours = 0;
  }
  return hours * MINUTES_PER_HOUR + minute;
}

const dateKey = (month: number, day: number): DateKey | null =>
  month >= 1 && month <= 12 && day >= 1 && day <= 31 ? `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` : null;

export interface Facts {
  amounts: Map<AmountKey, string>;
  times: Map<TimeKey, string>;
  dates: Map<DateKey, string>;
}

/** The amounts, times and dates of a text, each with the words that named it. */
export function factsOf(text: string): Facts {
  const facts: Facts = { amounts: new Map(), times: new Map(), dates: new Map() };
  // Dates first, and taken out of the text, so "2027-01-05" gives no amount and "1/5" no time.
  let rest = text;
  const take = (pattern: RegExp, read: (match: RegExpExecArray) => DateKey | null) => {
    rest = rest.replace(pattern, (...args) => {
      const match = args.slice(0, -2) as unknown as RegExpExecArray;
      const key = read(match);
      if (key) facts.dates.set(key, match[0]);
      return " ";
    });
  };
  take(ISO_DATE, (match) => dateKey(Number(match[1]), Number(match[2])));
  take(MONTH_DAY, (match) => dateKey(MONTHS[match[1].toLowerCase()], Number(match[2])));
  take(DAY_MONTH, (match) => dateKey(MONTHS[match[2].toLowerCase()], Number(match[1])));
  take(SLASH_DATE, (match) => dateKey(Number(match[1]), Number(match[2])));

  for (const pattern of [AMOUNT_BEFORE, AMOUNT_AFTER, AMOUNT_SIGN_AFTER]) {
    rest = rest.replace(pattern, (whole: string, number: string) => {
      facts.amounts.set(amountKey(number), whole.trim());
      return " ";
    });
  }
  rest = rest.replace(CLOCK, (whole: string, hour: string, minute: string, meridiem?: string) => {
    facts.times.set(timeKey(Number(hour), Number(minute), meridiem), wordsOf(whole));
    return " ";
  });
  rest.replace(HOUR_ONLY, (whole: string, hour: string, meridiem: string) => {
    facts.times.set(timeKey(Number(hour), 0, meridiem), wordsOf(whole));
    return " ";
  });
  return facts;
}

/** Adds the facts of a text to a set of facts. */
export function addFacts(into: Facts, text: string): void {
  const found = factsOf(text);
  for (const [key, words] of found.amounts) into.amounts.set(key, words);
  for (const [key, words] of found.times) into.times.set(key, words);
  for (const [key, words] of found.dates) into.dates.set(key, words);
}

export const noFacts = (): Facts => ({ amounts: new Map(), times: new Map(), dates: new Map() });
