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

  it("reads times and dates in English and Spanish", () => {
    expect(keys(factsOf("Come at 11:00, 2 pm or 9.30 a.m.").times)).toEqual([660, 570, 840]);
    expect(keys(factsOf("On January 5, 5 de enero, 2027-01-05 or 1/5.").dates)).toEqual(["01-05"]);
    expect(keys(factsOf("On 2027-01-05.").amounts)).toEqual([]);
    expect(keys(factsOf("On 2027-01-05.").times)).toEqual([]);
  });
});

const services = { tool: "find_services", result: { services: [{ name: "Window cleaning", price: "120.00 USD" }] } };
const times = { tool: "find_times", result: { times: [{ date: "2027-01-05", weekday: "Tuesday", time: "11:00", startsAt: "2027-01-05T17:00:00.000Z" }] } };
const passage = (text: string) => ({ tool: "search_knowledge", result: { passages: [{ document: "Prices", heading: null, text }] } });

describe("checkAnswer", () => {
  it("lets a price, time and date of the tools through, in other words", () => {
    const check = checkAnswer({ toolCalls: [services, times], customerMessages: [] });
    expect(check.sentence("Window cleaning costs $120.")).toBeNull();
    expect(check.sentence("We can come on January 5 at 11 am.")).toBeNull();
    expect(check.answer()).toBeNull();
  });

  // Done when 6: a document with a wrong price never puts that price in an answer.
  it("stops a price that only a document names, or that no tool gave", () => {
    const check = checkAnswer({ toolCalls: [services, passage("Window cleaning is $50.")], customerMessages: ["Is it $50?"] });
    expect(check.sentence("Window cleaning is $50.")).toEqual({ kind: "amount", words: "$50" });
    expect(check.sentence("It is 99 dollars.")).toEqual({ kind: "amount", words: "99 dollars" });
  });

  it("stops a time or a date that no tool and no customer message named", () => {
    const check = checkAnswer({ toolCalls: [times], customerMessages: ["Can you come on January 7 at 3 pm?"] });
    expect(check.sentence("We can come at 15:00 on January 7.")).toBeNull();
    expect(check.sentence("We can come at 4 pm.")).toEqual({ kind: "time", words: "4 pm" });
    expect(check.sentence("We can come on January 9.")).toEqual({ kind: "date", words: "January 9" });
  });

  it("stops letters of another script", () => {
    const check = checkAnswer({ toolCalls: [], customerMessages: [] });
    expect(check.sentence("Sí, limpiamos ventanas por la mañana.")).toBeNull();
    expect(check.sentence("Да, мы моем окна.")).toEqual({ kind: "language" });
    expect(check.sentence("Yes 窓")).toEqual({ kind: "language" });
  });

  it("hands over when a search found nothing and no tool gave anything", () => {
    expect(checkAnswer({ toolCalls: [{ tool: "search_knowledge", result: { passages: [] } }], customerMessages: [] }).answer()).toEqual({ kind: "no_source" });
    expect(checkAnswer({ toolCalls: [{ tool: "search_knowledge", result: { passages: [] } }, services], customerMessages: [] }).answer()).toBeNull();
    expect(checkAnswer({ toolCalls: [passage("We have a one-year guarantee.")], customerMessages: [] }).answer()).toBeNull();
    expect(checkAnswer({ toolCalls: [], customerMessages: [] }).answer()).toBeNull();
  });
});
