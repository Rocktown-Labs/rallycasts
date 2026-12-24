import { describe, expect, it } from "vitest";

import { parseGameScore, summarizeBestOfThree } from "./match-scores";

describe("parseGameScore", () => {
  it("accepts whole non-negative points, trimmed", () => {
    expect(parseGameScore("11")).toBe(11);
    expect(parseGameScore(" 0 ")).toBe(0);
  });

  it("rejects blanks, negatives, fractions and junk", () => {
    for (const value of ["", " ", "-1", "7.5", "1e2", "abc", "1000"]) {
      expect(parseGameScore(value)).toBeNull();
    }
  });
});

describe("summarizeBestOfThree", () => {
  it("summarizes a two-game sweep and skips the empty third game", () => {
    expect(
      summarizeBestOfThree([
        { one: "11", two: "7" },
        { one: "11", two: "9" },
        { one: "", two: "" },
      ])
    ).toEqual({
      note: "Best of 3: 11-7, 11-9",
      oneWins: 2,
      twoWins: 0,
      winner: "one",
    });
  });

  it("refuses whitespace, negative or half-filled games instead of inventing results", () => {
    expect(
      summarizeBestOfThree([
        { one: "11", two: " " },
        { one: "11", two: "5" },
      ])
    ).toBeNull();
    expect(
      summarizeBestOfThree([
        { one: "11", two: "-1" },
        { one: "11", two: "5" },
      ])
    ).toBeNull();
  });

  it("needs a player to reach two wins", () => {
    expect(
      summarizeBestOfThree([
        { one: "11", two: "7" },
        { one: "7", two: "11" },
      ])
    ).toBeNull();
  });
});
