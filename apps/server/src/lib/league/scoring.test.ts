import { describe, expect, it } from "vitest";

import {
  countGames,
  isValidGameScore,
  scoreMatchup,
  winsNeeded,
} from "./scoring";
import type { ScoreRules } from "./scoring";

const to11: ScoreRules = { bestOf: 1, pointTarget: 11, winBy: 2 };

describe("isValidGameScore", () => {
  it.each([
    { a: 11, b: 9, rules: to11, valid: true },
    { a: 11, b: 0, rules: to11, valid: true },
    { a: 11, b: 10, reason: "GAME_NOT_FINISHED", rules: to11, valid: false },
    { a: 12, b: 10, rules: to11, valid: true },
    { a: 25, b: 23, rules: to11, valid: true },
    { a: 15, b: 3, reason: "IMPOSSIBLE_SCORE", rules: to11, valid: false },
    { a: 10, b: 8, reason: "GAME_NOT_FINISHED", rules: to11, valid: false },
    { a: 9, b: 9, reason: "TIE", rules: to11, valid: false },
    {
      a: 15,
      b: 14,
      reason: "GAME_NOT_FINISHED",
      rules: { ...to11, pointTarget: 15 },
      valid: false,
    },
    { a: 21, b: 19, rules: { ...to11, pointTarget: 21 }, valid: true },
    { a: 11, b: 10, rules: { ...to11, winBy: 1 }, valid: true },
    {
      a: 12,
      b: 11,
      reason: "IMPOSSIBLE_SCORE",
      rules: { ...to11, winBy: 1 },
      valid: false,
    },
    { a: -1, b: 11, reason: "OUT_OF_RANGE", rules: to11, valid: false },
    { a: 11.5, b: 9, reason: "OUT_OF_RANGE", rules: to11, valid: false },
    { a: 100, b: 98, reason: "OUT_OF_RANGE", rules: to11, valid: false },
  ])(
    "$a-$b to $rules.pointTarget → $valid",
    ({ a, b, reason, rules, valid }) => {
      const result = isValidGameScore({ a, b }, rules);
      expect(result.valid).toBe(valid);
      if (reason) {
        expect(result.reason).toBe(reason);
      }
    }
  );

  it("reports the winner", () => {
    expect(isValidGameScore({ a: 7, b: 11 }, to11).winner).toBe("b");
  });
});

describe("scoreMatchup", () => {
  it("scores a best-of-1", () => {
    const result = scoreMatchup({ games: [{ a: 11, b: 7 }] }, to11);
    expect(result.ok && result.value).toMatchObject({
      gamesWonA: 1,
      gamesWonB: 0,
      pointsA: 11,
      pointsB: 7,
      status: "completed",
      winnerSide: "a",
    });
  });

  it("scores best-of-3 at 2-0 and 2-1", () => {
    const bo3 = { ...to11, bestOf: 3 as const };
    const sweep = scoreMatchup(
      {
        games: [
          { a: 11, b: 5 },
          { a: 11, b: 9 },
        ],
      },
      bo3
    );
    expect(sweep.ok && sweep.value.gamesWonA).toBe(2);
    const decider = scoreMatchup(
      {
        games: [
          { a: 11, b: 5 },
          { a: 8, b: 11 },
          { a: 9, b: 11 },
        ],
      },
      bo3
    );
    expect(decider.ok && decider.value).toMatchObject({
      gamesWonA: 1,
      gamesWonB: 2,
      pointsA: 28,
      pointsB: 27,
      winnerSide: "b",
    });
  });

  it("scores a best-of-5", () => {
    const result = scoreMatchup(
      {
        games: [
          { a: 11, b: 5 },
          { a: 5, b: 11 },
          { a: 11, b: 5 },
          { a: 5, b: 11 },
          { a: 13, b: 11 },
        ],
      },
      { ...to11, bestOf: 5 }
    );
    expect(result.ok && result.value.gamesWonA).toBe(3);
  });

  it("rejects games after a side clinched", () => {
    const result = scoreMatchup(
      {
        games: [
          { a: 11, b: 5 },
          { a: 11, b: 5 },
          { a: 5, b: 11 },
        ],
      },
      { ...to11, bestOf: 3 }
    );
    expect(!result.ok && result.details).toEqual({
      index: 2,
      reason: "GAMES_AFTER_CLINCH",
    });
  });

  it("rejects too many games, unfinished matches, and bad games", () => {
    const tooMany = scoreMatchup(
      {
        games: [
          { a: 11, b: 5 },
          { a: 11, b: 5 },
        ],
      },
      to11
    );
    expect(!tooMany.ok && tooMany.details?.reason).toBe("TOO_MANY_GAMES");

    const unfinished = scoreMatchup(
      { games: [{ a: 11, b: 5 }] },
      { ...to11, bestOf: 3 }
    );
    expect(!unfinished.ok && unfinished.details?.reason).toBe(
      "MATCH_NOT_COMPLETE"
    );

    const bad = scoreMatchup({ games: [{ a: 11, b: 10 }] }, to11);
    expect(!bad.ok && bad.code).toBe("INVALID_SCORE");
    expect(!bad.ok && bad.details).toEqual({
      index: 0,
      reason: "GAME_NOT_FINISHED",
    });

    const empty = scoreMatchup({ games: [] }, to11);
    expect(!empty.ok && empty.details?.reason).toBe("MATCH_NOT_COMPLETE");
  });

  it("totals a forfeit as target-0 per game needed", () => {
    const result = scoreMatchup({ forfeitWinner: "b" }, { ...to11, bestOf: 3 });
    expect(result.ok && result.value).toMatchObject({
      gamesWonA: 0,
      gamesWonB: 2,
      pointsA: 0,
      pointsB: 22,
      status: "forfeit",
      winnerSide: "b",
    });
  });

  it("rejects a forfeit with game scores", () => {
    const result = scoreMatchup(
      { forfeitWinner: "a", games: [{ a: 11, b: 0 }] },
      to11
    );
    expect(!result.ok && result.details?.reason).toBe("FORFEIT_WITH_GAMES");
  });

  it("rejects an unsupported best-of", () => {
    const result = scoreMatchup({ games: [] }, {
      ...to11,
      bestOf: 2,
    } as unknown as ScoreRules);
    expect(!result.ok && result.code).toBe("VALIDATION_ERROR");
  });
});

describe("helpers", () => {
  it("knows the wins needed", () => {
    expect([winsNeeded(1), winsNeeded(3), winsNeeded(5)]).toEqual([1, 2, 3]);
  });

  it("counts stored games", () => {
    expect(
      countGames([
        { a: 11, b: 5 },
        { a: 5, b: 11 },
        { a: 11, b: 9 },
      ])
    ).toEqual({ gamesWonA: 2, gamesWonB: 1 });
  });
});
