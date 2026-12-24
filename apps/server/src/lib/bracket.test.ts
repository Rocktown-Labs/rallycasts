import { describe, expect, it } from "vitest";

import {
  buildRoundRobinMatches,
  buildSingleEliminationMatches,
  planSingleEliminationAdvancement,
  singleEliminationRoundCount,
  standardSeedOrder,
} from "./bracket";
import type { BracketMatchInput, GeneratedMatch } from "./bracket";

const players = (count: number) =>
  Array.from({ length: count }, (_, index) => `seed-${index + 1}`);

const idFactory = () => {
  let next = 0;
  return () => {
    next += 1;
    return `m${next}`;
  };
};

const build = (count: number) =>
  buildSingleEliminationMatches({
    courtLabels: ["Court 1", "Court 2"],
    createId: idFactory(),
    eventId: "event-1",
    now: new Date("2026-01-01T00:00:00Z"),
    playerIds: players(count),
  });

const roundOf = (matches: GeneratedMatch[], round: number) =>
  matches
    .filter((match) => match.round === round)
    .toSorted(
      (left, right) => left.createdAt.getTime() - right.createdAt.getTime()
    );

describe("standardSeedOrder", () => {
  it("keeps seeds 1 and 2 apart until the final", () => {
    expect(standardSeedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
    expect(standardSeedOrder(4)).toEqual([1, 4, 2, 3]);
    expect(standardSeedOrder(2)).toEqual([1, 2]);
  });
});

describe("buildSingleEliminationMatches", () => {
  it("never pairs seed 1 with seed 2 in round one", () => {
    const firstRound = roundOf(build(8), 1);
    expect(firstRound).toHaveLength(4);
    expect(firstRound[0]).toMatchObject({
      playerOneUserId: "seed-1",
      playerTwoUserId: "seed-8",
      status: "scheduled",
    });
    for (const match of firstRound) {
      const pair = new Set([match.playerOneUserId, match.playerTwoUserId]);
      expect(pair.has("seed-1") && pair.has("seed-2")).toBe(false);
    }
  });

  it("creates placeholder rounds through the final", () => {
    const matches = build(8);
    expect(roundOf(matches, 2)).toHaveLength(2);
    expect(roundOf(matches, 3)).toHaveLength(1);
    expect(singleEliminationRoundCount(8)).toBe(3);
    for (const match of roundOf(matches, 3)) {
      expect(match.playerOneUserId).toBeNull();
      expect(match.playerTwoUserId).toBeNull();
    }
  });

  it("gives top seeds real byes and advances them into round two", () => {
    const matches = build(5);
    const firstRound = roundOf(matches, 1);
    const byes = firstRound.filter((match) => match.status === "completed");
    expect(byes).toHaveLength(3);
    for (const bye of byes) {
      expect(bye.playerTwoUserId).toBeNull();
      expect(bye.winnerUserId).toBe(bye.playerOneUserId);
    }
    const advanced = roundOf(matches, 2).flatMap((match) => [
      match.playerOneUserId,
      match.playerTwoUserId,
    ]);
    expect(advanced).toEqual(
      expect.arrayContaining(["seed-1", "seed-2", "seed-3"])
    );
  });

  it("handles a three-player field", () => {
    const matches = build(3);
    const firstRound = roundOf(matches, 1);
    expect(firstRound[0]).toMatchObject({
      playerOneUserId: "seed-1",
      status: "completed",
      winnerUserId: "seed-1",
    });
    expect(roundOf(matches, 2)[0]?.playerOneUserId).toBe("seed-1");
  });
});

describe("buildRoundRobinMatches", () => {
  it.each([4, 5, 6])(
    "schedules %i players with no overlap inside a round",
    (count) => {
      const matches = buildRoundRobinMatches({
        courtLabels: ["Court 1"],
        createId: idFactory(),
        eventId: "event-1",
        playerIds: players(count),
      });
      const rounds = new Set(matches.map((match) => match.round));
      for (const round of rounds) {
        const seen = matches
          .flatMap((match) =>
            match.round === round
              ? [match.playerOneUserId, match.playerTwoUserId]
              : []
          )
          .filter(Boolean);
        expect(new Set(seen).size).toBe(seen.length);
      }
      const pairs = new Set(
        matches
          .filter((match) => match.playerOneUserId && match.playerTwoUserId)
          .map((match) =>
            [match.playerOneUserId, match.playerTwoUserId].toSorted().join("|")
          )
      );
      expect(pairs.size).toBe((count * (count - 1)) / 2);
    }
  );
});

const byCreation = (left: BracketMatchInput, right: BracketMatchInput) =>
  (left.createdAt?.getTime() ?? 0) - (right.createdAt?.getTime() ?? 0);

const toInput = (matches: GeneratedMatch[]): BracketMatchInput[] =>
  matches.map((match) => ({ ...match }));

describe("planSingleEliminationAdvancement", () => {
  it("advances one confirmed winner immediately", () => {
    const matches = toInput(build(8));
    const firstRound = matches
      .filter((match) => match.round === 1)
      .toSorted(
        (left, right) =>
          (left.createdAt?.getTime() ?? 0) - (right.createdAt?.getTime() ?? 0)
      );
    const [first] = firstRound;
    if (!first) {
      throw new Error("missing first match");
    }
    first.status = "completed";
    first.winnerUserId = first.playerOneUserId ?? null;

    const plan = planSingleEliminationAdvancement(matches);
    const [semifinal] = matches
      .filter((match) => match.round === 2)
      .toSorted(
        (left, right) =>
          (left.createdAt?.getTime() ?? 0) - (right.createdAt?.getTime() ?? 0)
      );
    const update = plan.updates.find((item) => item.id === semifinal?.id);
    expect(update?.playerOneUserId).toBe("seed-1");
    expect(update?.playerTwoUserId ?? null).toBeNull();
    expect(plan.readyMatchIds).not.toContain(semifinal?.id);
    expect(plan.championUserId).toBeNull();
  });

  it("keeps later winners in their own slot when an earlier match is cancelled", () => {
    const matches = toInput(build(8));
    const [, second, third] = matches
      .filter((match) => match.round === 1)
      .toSorted(byCreation);
    if (!(second && third)) {
      throw new Error("missing first-round matches");
    }
    second.status = "cancelled";
    third.status = "completed";
    third.winnerUserId = third.playerOneUserId ?? null;

    const plan = planSingleEliminationAdvancement(matches);
    const [firstSemi, secondSemi] = matches
      .filter((match) => match.round === 2)
      .toSorted(byCreation);
    // Match 3 feeds side one of semifinal 2, not side two of semifinal 1.
    expect(plan.updates.find((item) => item.id === firstSemi?.id)).toBe(
      undefined
    );
    const update = plan.updates.find((item) => item.id === secondSemi?.id);
    expect(update?.playerOneUserId).toBe(third.winnerUserId);
    expect(update?.playerTwoUserId ?? null).toBeNull();
  });

  it("names the champion once the final is complete", () => {
    const matches = toInput(build(2));
    const [final] = matches;
    if (!final) {
      throw new Error("missing final");
    }
    final.status = "completed";
    final.winnerUserId = "seed-2";
    expect(planSingleEliminationAdvancement(matches).championUserId).toBe(
      "seed-2"
    );
  });
});
