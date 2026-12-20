import { describe, expect, it } from "vitest";
import { BigIntScalar, DateTimeScalar } from "./scalars";

// #142: values of variables that the scalars used to read loosely.

describe("DateTime", () => {
  it("takes ISO 8601 with Z or an offset", () => {
    expect(DateTimeScalar.parseValue("2026-12-19T15:00:00Z")).toEqual(new Date("2026-12-19T15:00:00Z"));
    expect(DateTimeScalar.parseValue("2026-12-19T15:00:00.123Z")).toEqual(new Date("2026-12-19T15:00:00.123Z"));
    expect(DateTimeScalar.parseValue("2026-12-19T09:00-06:00")).toEqual(new Date("2026-12-19T15:00:00Z"));
  });

  it("refuses a time without a zone, which the server would read in its own zone", () => {
    expect(() => DateTimeScalar.parseValue("2025-03-01 10:00")).toThrow(TypeError);
    expect(() => DateTimeScalar.parseValue("2025-03-01T10:00")).toThrow(TypeError);
    expect(() => DateTimeScalar.parseValue("2025-03-01")).toThrow(TypeError);
    expect(() => DateTimeScalar.parseValue("March 1, 2025")).toThrow(TypeError);
    expect(() => DateTimeScalar.parseValue(1_740_823_200_000)).toThrow(TypeError);
  });

  it("refuses a day that does not exist", () => {
    expect(() => DateTimeScalar.parseValue("2025-02-30T10:00:00Z")).toThrow(TypeError);
  });
});

describe("BigInt", () => {
  it("takes whole numbers as text, also beyond 2^53", () => {
    expect(BigIntScalar.parseValue("9007199254740993")).toBe(BigInt("9007199254740993"));
    expect(BigIntScalar.parseValue("-140")).toBe(BigInt(-140));
  });

  it("refuses a JSON number, which JSON may already have rounded", () => {
    expect(() => BigIntScalar.parseValue(140)).toThrow(TypeError);
    expect(() => BigIntScalar.parseValue(9007199254740993)).toThrow(TypeError);
  });
});
