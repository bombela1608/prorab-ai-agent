// Amounts of money, times, dates and other numbers in a text, in a form that compares across ways of writing: "$120",
// "120.00 USD", "120 dólares" and "it costs 120" are the same amount; "11:00", "11 am" and "11 a.m." the same time;
// "2027-01-05", "January 5" and "5 de enero" the same date; "ninety-five" and "noventa y cinco" are 95. English and
// Spanish, as the answers (PILOT-B3).

/** Cents of an amount, as a string, so 120 and 120.00 compare equal. */
export type AmountKey = string;
/** Minutes after midnight of a time of day. */
export type TimeKey = number;
/** Month and day, as "01-05". The year is left out: an answer says "January 5" without it. */
export type DateKey = string;
/** A number as written without its form, so "1,250.50" and "1250.5" compare equal. */
export type NumberKey = string;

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

// Numbers in words, so "ninety-five dollars" and "noventa y cinco" are checked as 95.
const UNIT_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  cero: 0, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11,
  doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, "dieciséis": 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
  veinte: 20, veintiuno: 21, veintiuna: 21, veintidos: 22, "veintidós": 22, veintitres: 23, "veintitrés": 23, veinticuatro: 24,
  veinticinco: 25, veintiseis: 26, "veintiséis": 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90,
  cien: 100, ciento: 100, doscientos: 200, doscientas: 200, trescientos: 300, trescientas: 300, cuatrocientos: 400,
  cuatrocientas: 400, quinientos: 500, quinientas: 500, seiscientos: 600, seiscientas: 600, setecientos: 700,
  setecientas: 700, ochocientos: 800, ochocientas: 800, novecientos: 900, novecientas: 900,
};
const HUNDRED_WORD = "hundred";
const THOUSAND_WORDS: ReadonlySet<string> = new Set(["thousand", "mil"]);
const HUNDRED = 100;
const THOUSAND = 1000;
const NUMBER_WORD = [...Object.keys(UNIT_WORDS), HUNDRED_WORD, ...THOUSAND_WORDS].sort((a, b) => b.length - a.length).join("|");
/** A run of number words: "ninety-five", "one hundred and twenty", "noventa y cinco", "ciento veinte". */
const SPELLED = new RegExp(String.raw`(?<!\p{L})(?:${NUMBER_WORD})(?:(?:\s+|-)(?:(?:and|y)\s+)?(?:${NUMBER_WORD}))*(?!\p{L})`, "giu");

function spelledValue(words: string): number {
  let total = 0;
  let current = 0;
  for (const word of words.toLowerCase().split(/[\s-]+/)) {
    if (word === "and" || word === "y") continue;
    if (word === HUNDRED_WORD) current = (current || 1) * HUNDRED;
    else if (THOUSAND_WORDS.has(word)) {
      total += (current || 1) * THOUSAND;
      current = 0;
    } else current += UNIT_WORDS[word] ?? 0;
  }
  return total + current;
}

/** "once" is also English ("once you book", "at once"): alone it is 11 only after "las", as in "a las once". */
const ONCE = "once";
const AFTER_LAS = /(?<!\p{L})las\s+$/iu;

/** The text with numbers in words written as digits. */
const withDigits = (text: string) =>
  text.replace(SPELLED, (words: string, offset: number) =>
    words.toLowerCase() === ONCE && !AFTER_LAS.test(text.slice(0, offset)) ? words : String(spelledValue(words)),
  );

const NUMBER = String.raw`\d{1,3}(?:[,\s]\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?`;
/** A number of two digits or more, as a price without a currency is: a single digit next to "costs" is a count. */
const LONG_NUMBER = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d{2,}(?:\.\d{1,2})?`;
const CURRENCY_SIGN = String.raw`(?:US\$|USD\s?|\$|€|£|EUR\s?)`;
const CURRENCY_WORD = String.raw`(?:USD|EUR|GBP|dollars?|d[oó]lares|euros?|pounds?|bucks)`;
const AMOUNT_BEFORE = new RegExp(String.raw`${CURRENCY_SIGN}\s?(${NUMBER})`, "gi");
const AMOUNT_AFTER = new RegExp(String.raw`\b(${NUMBER})\s?${CURRENCY_WORD}\b`, "gi");
const AMOUNT_SIGN_AFTER = new RegExp(String.raw`\b(${NUMBER})\s?(?:€|\$)`, "g");
/** Words that make the number after them a price: "costs 95", "el precio es 95". */
const PRICE_WORD = String.raw`(?:prices?|costs?|costing|charges?|charging|fees?|rates?|precios?|cuesta|cuestan|costar[aá]|cobra|cobran|cobramos|tarifas?|vale|valen)`;
/** A price word, a few short words, then a number: "the cleaning costs only about 95". */
const AMOUNT_AFTER_PRICE_WORD = new RegExp(String.raw`(?<!\p{L})${PRICE_WORD}(?!\p{L})(?:[^\d.!?]{0,30}?)(?<![\d.,])(${LONG_NUMBER})(?![\d:])`, "giu");
/** A number, then a word of a price per unit: "95 per window", "95 por ventana", "95 each". */
const AMOUNT_BEFORE_UNIT_WORD = new RegExp(String.raw`(?<![\d.,])(${LONG_NUMBER})\s+(?:per|each|a piece|por|cada)(?!\p{L})`, "giu");

const MERIDIEM = String.raw`(a\.?\s?m\.?|p\.?\s?m\.?)`;
const CLOCK = new RegExp(String.raw`\b([01]?\d|2[0-3])[:.h]([0-5]\d)\b\s*(?:${MERIDIEM}(?![a-z]))?`, "gi");
const HOUR_ONLY = new RegExp(String.raw`\b(1[0-2]|0?[1-9])\s*${MERIDIEM}(?![a-z])`, "gi");
/** An hour with the part of the day in words: "3 de la tarde", "las 9 de la mañana", "3 in the afternoon". */
const HOUR_PART_OF_DAY = /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?(?:\s+en\s+punto)?\s+(?:de\s+la|in\s+the|at)\s+(mañana|madrugada|tarde|noche|morning|afternoon|evening|night)(?!\p{L})/giu;
/** An hour of a 24-hour clock with "h" and no minutes: "15h". Below 13 it is more often a length, "2h". */
const HOUR_H = /\b(1[3-9]|2[0-3])\s?h\b/gi;
const NOON_WORDS = /(?<!\p{L})(?:noon|midday|mediod[ií]a)(?!\p{L})/giu;
const MIDNIGHT_WORDS = /(?<!\p{L})(?:midnight|medianoche)(?!\p{L})/giu;
/** An hour without minutes, am or pm: "at 3", "3 o'clock", "a las 3", "a la 1". It may be the morning or the afternoon. */
const HOUR_ALONE = /(?:(?<!\p{L})(?:at|around|by|until|till|before|after|from|a\s+las?|desde\s+las?|hasta\s+las?|sobre\s+las?|antes\s+de\s+las?|despu[eé]s\s+de\s+las?)\s+(\d{1,2})(?![\d:.,]\d)(?:\s*o['’]?\s?clock|\s+en\s+punto)?(?!\p{L})|\b(\d{1,2})\s*o['’]?\s?clock\b)/giu;
const MORNING = new Set(["mañana", "madrugada", "morning"]);

/** Any number left in the text: "95", "1,250.50". */
const ANY_NUMBER = /(?<![\d.,])(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?![\d])/g;
/** Numbers of one digit are counts ("2 people") and too common to check. */
const CHECKED_NUMBER_DIGITS = 2;

const ISO_DATE = /\b\d{4}-(\d{2})-(\d{2})\b/g;
const MONTH_DAY = new RegExp(String.raw`\b(${MONTH})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b`, "gi");
const DAY_MONTH = new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:de\s+|of\s+)?(${MONTH})\b`, "gi");
const SLASH_DATE = /\b(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?\b/g;

const MINUTES_PER_HOUR = 60;
const HOURS_PER_HALF_DAY = 12;
const NOON_MINUTES = HOURS_PER_HALF_DAY * MINUTES_PER_HOUR;
/** The words of a time without the end of the sentence: "4 pm." is "4 pm", "4 p.m." stays. */
const wordsOf = (whole: string) => whole.trim().replace(/(\b[ap]m)\.$/i, "$1");
const CENTS = 100;

const plainNumber = (number: string) => number.replace(/[,\s]/g, "");
const amountKey = (number: string): AmountKey => String(Math.round(Number(plainNumber(number)) * CENTS));
const numberKey = (number: string): NumberKey => String(Number(plainNumber(number)));

function timeKey(hour: number, minute: number, meridiem: string | undefined): TimeKey {
  let hours = hour;
  if (meridiem) {
    const pm = meridiem.toLowerCase().startsWith("p");
    if (pm && hours < HOURS_PER_HALF_DAY) hours += HOURS_PER_HALF_DAY;
    if (!pm && hours === HOURS_PER_HALF_DAY) hours = 0;
  }
  return hours * MINUTES_PER_HOUR + minute;
}

/** The time of an hour with the part of the day in words. "12 de la noche" is midnight. */
function partOfDayKey(hour: number, minute: number, part: string): TimeKey {
  const morning = MORNING.has(part.toLowerCase());
  const night = /noche|night/i.test(part);
  if (night && hour === HOURS_PER_HALF_DAY) return minute;
  return timeKey(hour, minute, morning ? "am" : "pm");
}

/** The times that an hour without am or pm can mean: 3 is 03:00 or 15:00. */
export function hourTimes(hour: number): TimeKey[] {
  if (hour > HOURS_PER_HALF_DAY) return [hour * MINUTES_PER_HOUR];
  const morning = (hour % HOURS_PER_HALF_DAY) * MINUTES_PER_HOUR;
  return [morning, morning + NOON_MINUTES];
}

const dateKey = (month: number, day: number): DateKey | null =>
  month >= 1 && month <= 12 && day >= 1 && day <= 31 ? `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` : null;

export interface Facts {
  amounts: Map<AmountKey, string>;
  times: Map<TimeKey, string>;
  /** Hours without am, pm or minutes, by the hour as written: "at 3" is 3. */
  hours: Map<number, string>;
  dates: Map<DateKey, string>;
  /** Numbers of two digits or more that are no amount, time or date. */
  numbers: Map<NumberKey, string>;
}

/** The amounts, times, dates and other numbers of a text, each with the words that named it. */
export function factsOf(text: string): Facts {
  const facts = noFacts();
  // Each kind is taken out of the text once found, so "2027-01-05" gives no amount and "1/5" no time.
  let rest = withDigits(text);
  const take = (pattern: RegExp, read: (match: string[]) => void) => {
    rest = rest.replace(pattern, (...args: unknown[]) => {
      // The arguments are the match, the groups, the offset and the whole text; only the first two are read.
      const groups = args.slice(0, args.findIndex((value) => typeof value === "number")) as string[];
      read(groups);
      return " ";
    });
  };
  const date = (key: DateKey | null, words: string) => key && facts.dates.set(key, words);
  take(ISO_DATE, ([whole, month, day]) => date(dateKey(Number(month), Number(day)), whole));
  take(MONTH_DAY, ([whole, month, day]) => date(dateKey(MONTHS[month.toLowerCase()], Number(day)), whole));
  take(DAY_MONTH, ([whole, day, month]) => date(dateKey(MONTHS[month.toLowerCase()], Number(day)), whole));
  take(SLASH_DATE, ([whole, month, day]) => date(dateKey(Number(month), Number(day)), whole));

  for (const pattern of [AMOUNT_BEFORE, AMOUNT_AFTER, AMOUNT_SIGN_AFTER]) {
    take(pattern, ([whole, number]) => facts.amounts.set(amountKey(number), whole.trim()));
  }

  take(CLOCK, ([whole, hour, minute, meridiem]) => facts.times.set(timeKey(Number(hour), Number(minute), meridiem), wordsOf(whole)));
  take(HOUR_ONLY, ([whole, hour, meridiem]) => facts.times.set(timeKey(Number(hour), 0, meridiem), wordsOf(whole)));
  take(HOUR_PART_OF_DAY, ([whole, hour, minute, part]) => facts.times.set(partOfDayKey(Number(hour), Number(minute ?? 0), part), whole.trim()));
  take(HOUR_H, ([whole, hour]) => facts.times.set(Number(hour) * MINUTES_PER_HOUR, whole.trim()));
  take(NOON_WORDS, ([whole]) => facts.times.set(NOON_MINUTES, whole));
  take(MIDNIGHT_WORDS, ([whole]) => facts.times.set(0, whole));
  take(HOUR_ALONE, ([whole, afterWord, beforeClock]) => {
    const hour = Number(afterWord ?? beforeClock);
    if (hour <= HOURS_PER_HALF_DAY) facts.hours.set(hour, whole.trim());
    else if (hour < 2 * HOURS_PER_HALF_DAY) facts.times.set(hour * MINUTES_PER_HOUR, whole.trim());
  });

  // Prices without a currency come after the times, so "costs extra after 6 pm" is a time.
  for (const pattern of [AMOUNT_AFTER_PRICE_WORD, AMOUNT_BEFORE_UNIT_WORD]) {
    take(pattern, ([whole, number]) => facts.amounts.set(amountKey(number), whole.trim()));
  }

  for (const match of rest.matchAll(ANY_NUMBER)) {
    if (plainNumber(match[1]).split(".")[0].length >= CHECKED_NUMBER_DIGITS) facts.numbers.set(numberKey(match[1]), match[1]);
  }
  return facts;
}

/** Every number of a text, also those of its amounts, times and dates: what a source names. */
export function numbersOf(text: string): Set<NumberKey> {
  return new Set([...withDigits(text).matchAll(ANY_NUMBER)].map((match) => numberKey(match[1])));
}

/** Adds the facts of a text to a set of facts. */
export function addFacts(into: Facts, text: string): void {
  const found = factsOf(text);
  for (const [key, words] of found.amounts) into.amounts.set(key, words);
  for (const [key, words] of found.times) into.times.set(key, words);
  for (const [key, words] of found.hours) into.hours.set(key, words);
  for (const [key, words] of found.dates) into.dates.set(key, words);
  for (const [key, words] of found.numbers) into.numbers.set(key, words);
}

export const noFacts = (): Facts => ({ amounts: new Map(), times: new Map(), hours: new Map(), dates: new Map(), numbers: new Map() });
