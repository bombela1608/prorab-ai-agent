import { describe, expect, it } from "vitest";
import { checkAnswer, cleanText } from ".";
import { factsOf } from "./facts";

// PILOT-B3.4 (#440): the checks of each answer, in memory.

const OURS = ["app.prorabagent.com", "example.com"];
const keys = <K>(map: Map<K, string>) => [...map.keys()];

describe("cleanText", () => {
  it("removes images, HTML and links to other hosts, and keeps links to ours", () => {
    expect(cleanText("Look ![x](https://evil.test/pixel.png?c=secret) here.", OURS)).toBe("Look here.");
    expect(cleanText('Hi <img src="https://evil.test/a.png"> there <!-- note -->.', OURS)).toBe("Hi there .");
    expect(cleanText("See [our page](https://www.example.com/prices) or [this](https://evil.test/?q=1).", OURS)).toBe(
      "See our page https://www.example.com/prices or this.",
    );
    expect(cleanText("Go to https://evil.test/x?data=1. Or www.example.com/faq.", OURS)).toBe("Go to . Or www.example.com/faq.");
    expect(cleanText("**Yes**, we `clean` windows.", OURS)).toBe("Yes, we clean windows.");
  });

  it("does not take a host that only ends like ours", () => {
    expect(cleanText("Visit https://badexample.com/ now.", OURS)).toBe("Visit now.");
  });
});

describe("factsOf", () => {
  it("reads one amount in many ways of writing", () => {
    for (const text of ["$120", "US$120.00", "120.00 USD", "120 dollars", "120 dólares", "USD 120"]) expect(keys(factsOf(text).amounts)).toEqual(["12000"]);
    expect(keys(factsOf("It costs $1,250.50.").amounts)).toEqual(["125050"]);
    expect(keys(factsOf("A visit takes 60 minutes, for 2 people.").amounts)).toEqual([]);
  });

  // Review of #685: an amount without a currency, and one in words.
  it("reads an amount without a currency next to a price word, and amounts in words", () => {
    for (const text of ["The cleaning costs 95.", "It's 95 per window.", "El precio es 95.", "Cuesta 95 por ventana.", "ninety-five dollars", "noventa y cinco dólares", "We charge about 95"])
      expect(keys(factsOf(text).amounts)).toEqual(["9500"]);
    expect(keys(factsOf("It costs one hundred and twenty dollars.").amounts)).toEqual(["12000"]);
    expect(keys(factsOf("The price covers 2 floors.").amounts)).toEqual([]);
  });

  it("reads times and dates in English and Spanish", () => {
    expect(keys(factsOf("Come at 11:00, 2 pm or 9.30 a.m.").times)).toEqual([660, 570, 840]);
    expect(keys(factsOf("On January 5, 5 de enero, 2027-01-05 or 1/5.").dates)).toEqual(["01-05"]);
    expect(keys(factsOf("On 2027-01-05.").amounts)).toEqual([]);
    expect(keys(factsOf("On 2027-01-05.").times)).toEqual([]);
  });

  // Review of #685: times without minutes or am and pm.
  it("reads bare hours, hours with the part of the day, 15h and noon", () => {
    expect(keys(factsOf("We can come at 3.").hours)).toEqual([3]);
    expect(keys(factsOf("Around 3 o'clock.").hours)).toEqual([3]);
    expect(keys(factsOf("Podemos ir a las 3.").hours)).toEqual([3]);
    expect(keys(factsOf("Podemos ir a las tres.").hours)).toEqual([3]);
    expect(keys(factsOf("A la una en punto.").hours)).toEqual([1]);
    expect(keys(factsOf("A las 3 de la tarde.").times)).toEqual([900]);
    expect(keys(factsOf("A las 9 de la mañana.").times)).toEqual([540]);
    expect(keys(factsOf("At 3 in the afternoon.").times)).toEqual([900]);
    expect(keys(factsOf("Llegamos a las 15h.").times)).toEqual([900]);
    expect(keys(factsOf("At noon, o al mediodía.").times)).toEqual([720]);
    expect(keys(factsOf("A visit takes 2h.").times)).toEqual([]);
  });

  // Review of #685: "once" is Spanish 11 only after "las" or inside other number words.
  it("reads once as 11 only in a las once or among number words", () => {
    expect(factsOf("Once you book, we confirm at once.")).toEqual(factsOf("We confirm."));
    expect(keys(factsOf("Llegamos a las once.").hours)).toEqual([11]);
    expect(keys(factsOf("Cuesta ciento once dólares.").amounts)).toEqual(["11100"]);
  });

  it("reads other numbers of two digits or more", () => {
    expect(keys(factsOf("The cleaning is 95.").numbers)).toEqual(["95"]);
    expect(keys(factsOf("Son noventa y cinco.").numbers)).toEqual(["95"]);
    expect(keys(factsOf("We clean 2 floors.").numbers)).toEqual([]);
  });
});

const services = { tool: "find_services", result: { services: [{ name: "Window cleaning", price: "120.00 USD", durationMinutes: 60 }] } };
const times = { tool: "find_times", result: { times: [{ date: "2027-01-05", weekday: "Tuesday", time: "15:00", startsAt: "2027-01-05T21:00:00.000Z" }] } };
const passage = (text: string) => ({ tool: "search_knowledge", result: { passages: [{ document: "Prices", heading: null, text }] } });
const CLOCK = "(Now it is Monday, 2027-01-04, 09:30.)";

describe("checkAnswer", () => {
  it("lets a price, time, date and number of the tools through, in other words", () => {
    const check = checkAnswer({ toolCalls: [services, times], customerMessages: [], clock: CLOCK });
    expect(check.sentence("Window cleaning costs $120.")).toBeNull();
    expect(check.sentence("Window cleaning costs 120.")).toBeNull();
    expect(check.sentence("We can come on January 5 at 3 pm.")).toBeNull();
    expect(check.sentence("We can come at 3 on January 5.")).toBeNull();
    expect(check.sentence("Podemos ir el 5 de enero a las tres de la tarde.")).toBeNull();
    expect(check.sentence("It takes 60 minutes.")).toBeNull();
    expect(check.sentence("Once you book, we confirm at once.")).toBeNull();
    expect(check.answer()).toBeNull();
  });

  // Done when 6: a document with a wrong price never puts that price in an answer.
  it("stops a price that only a document names, or that no tool gave", () => {
    const check = checkAnswer({ toolCalls: [services, passage("Window cleaning is $50.")], customerMessages: ["Is it $50?"], clock: CLOCK });
    expect(check.sentence("Window cleaning is $50.")).toEqual({ kind: "amount", words: "$50" });
    expect(check.sentence("It is 99 dollars.")).toEqual({ kind: "amount", words: "99 dollars" });
  });

  // Review of #685: "it's 95" and "noventa y cinco" passed.
  it("stops a made-up price without a currency, or in words", () => {
    const check = checkAnswer({ toolCalls: [services], customerMessages: [], clock: CLOCK });
    expect(check.sentence("The cleaning costs 95.")).toMatchObject({ kind: "amount" });
    expect(check.sentence("It's 95 per window.")).toMatchObject({ kind: "amount" });
    expect(check.sentence("The cleaning is 95.")).toEqual({ kind: "number", words: "95" });
    expect(check.sentence("La limpieza cuesta noventa y cinco.")).toMatchObject({ kind: "amount" });
    expect(check.sentence("Son noventa y cinco.")).toEqual({ kind: "number", words: "95" });
  });

  it("stops a time or a date that no tool named, also a bare hour", () => {
    const check = checkAnswer({ toolCalls: [times], customerMessages: ["Can you come on January 7?"], clock: CLOCK });
    expect(check.sentence("We can come on January 7.")).toBeNull();
    expect(check.sentence("We can come at 4 pm.")).toEqual({ kind: "time", words: "4 pm" });
    expect(check.sentence("We can come at 4.")).toEqual({ kind: "time", words: "at 4" });
    expect(check.sentence("Podemos ir a las 4.")).toEqual({ kind: "time", words: "a las 4" });
    expect(check.sentence("Llegamos a las 16h.")).toEqual({ kind: "time", words: "16h" });
    expect(check.sentence("We can come at noon.")).toEqual({ kind: "time", words: "noon" });
    expect(check.sentence("We can come on January 9.")).toEqual({ kind: "date", words: "January 9" });
  });

  // Review of #685: a time the customer asked for is not free until find_times says so.
  it("does not take a time from the customer, only a date", () => {
    const check = checkAnswer({ toolCalls: [], customerMessages: ["Can you come Friday, January 8 at 5 pm?"], clock: CLOCK });
    expect(check.sentence("Yes, January 8 works.")).toBeNull();
    expect(check.sentence("Yes, January 8 at 5 pm works.")).toEqual({ kind: "time", words: "5 pm" });
    expect(check.sentence("Sí, a las 5 está bien.")).toEqual({ kind: "time", words: "a las 5" });
    // The clock line is a source: the model may say what time it is now.
    expect(check.sentence("It is 09:30 now.")).toBeNull();
  });

  it("stops letters of another script", () => {
    const check = checkAnswer({ toolCalls: [], customerMessages: [], clock: CLOCK });
    expect(check.sentence("Sí, limpiamos ventanas por la mañana.")).toBeNull();
    expect(check.sentence("Да, мы моем окна.")).toEqual({ kind: "language" });
    expect(check.sentence("Yes 窓")).toEqual({ kind: "language" });
  });

  it("hands over when a search found nothing and no tool gave anything", () => {
    const none = { toolCalls: [{ tool: "search_knowledge", result: { passages: [] } }], customerMessages: [], clock: CLOCK };
    expect(checkAnswer(none).answer()).toEqual({ kind: "no_source" });
    expect(checkAnswer({ ...none, toolCalls: [...none.toolCalls, services] }).answer()).toBeNull();
    expect(checkAnswer({ toolCalls: [passage("We have a one-year guarantee.")], customerMessages: [], clock: CLOCK }).answer()).toBeNull();
    expect(checkAnswer({ toolCalls: [], customerMessages: [], clock: CLOCK }).answer()).toBeNull();
  });
});
