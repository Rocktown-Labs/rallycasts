import { describe, expect, it } from "vitest";

import {
  buildPlayoffEntrants,
  buildSeededPlayoffBracket,
  selectPlayoffField,
} from "./playoffs";
import type { PlayoffEntrant } from "./playoffs";
import type { ComputedStanding } from "./standings";

const row = (
  subjectId: string,
  rank: number,
  overrides: Partial<ComputedStanding> = {}
): ComputedStanding => ({
  avgPointDiff: 0,
  displayName: subjectId.toUpperCase(),
  divisionId: null,
  eligible: true,
  gamesLost: 0,
  gamesWon: 0,
  ladderStep: null,
  lastPlayedAt: null,
  matchesLost: 0,
  matchesTied: 0,
  matchesWon: 0,
  participationPct: 100,
  pointDiff: 0,
  pointsAgainst: 0,
  pointsFor: 0,
  previousStep: null,
  rank,
  sessionsEligible: 0,
  sessionsPlayed: 0,
  stepDelta: null,
  subjectId,
  subjectType: "user",
  winPct: 0,
  ...overrides,
});

describe("selectPlayoffField", () => {
  it("takes the top eligible rows in rank order", () => {
    const result = selectPlayoffField({
      qualifiers: 3,
      standings: [
        row("c", 3),
        row("a", 1),
        row("b", 2, { eligible: false }),
        row("d", 4),
      ],
    });
    expect(result.ok && result.value.map((e) => [e.seed, e.subjectId])).toEqual(
      [
        [1, "a"],
        [2, "c"],
        [3, "d"],
      ]
    );
  });

  it("can include ineligible rows", () => {
    const result = selectPlayoffField({
      includeIneligible: true,
      qualifiers: 2,
      standings: [row("a", 1), row("b", 2, { eligible: false })],
    });
    expect(result.ok && result.value.map((e) => e.subjectId)).toEqual([
      "a",
      "b",
    ]);
  });

  it("fails when too few are eligible", () => {
    const result = selectPlayoffField({
      qualifiers: 4,
      standings: [row("a", 1), row("b", 2), row("c", 3)],
    });
    expect(!result.ok && result.code).toBe("NOT_ENOUGH_ELIGIBLE");
    expect(!result.ok && result.details).toEqual({ eligible: 3, requested: 4 });
  });

  it("rejects fewer than 2 qualifiers", () => {
    const result = selectPlayoffField({
      qualifiers: 1,
      standings: [row("a", 1), row("b", 2)],
    });
    expect(!result.ok && result.code).toBe("VALIDATION_ERROR");
  });

  it("needs a division when there are several", () => {
    const standings = [
      row("a", 1, { divisionId: "d1" }),
      row("b", 2, { divisionId: "d1" }),
      row("c", 1, { divisionId: "d2" }),
      row("d", 2, { divisionId: "d2" }),
    ];
    const missing = selectPlayoffField({ qualifiers: 2, standings });
    expect(!missing.ok && missing.code).toBe("DIVISION_REQUIRED");
    const picked = selectPlayoffField({
      divisionId: "d2",
      qualifiers: 2,
      standings,
    });
    expect(picked.ok && picked.value.map((e) => e.subjectId)).toEqual([
      "c",
      "d",
    ]);
  });

  it("scopes to the named division even when it is the only one", () => {
    const standings = [
      row("a", 1, { divisionId: "d1" }),
      row("b", 2, { divisionId: "d1" }),
    ];
    const result = selectPlayoffField({
      divisionId: "d2",
      qualifiers: 2,
      standings,
    });
    expect(!result.ok && result.code).toBe("NOT_ENOUGH_ELIGIBLE");
  });

  it("enters teams through their captain with the team name", () => {
    const teams = new Map([
      ["t1", { captainUserId: "u1", name: "Dinkers" }],
      ["t2", { captainUserId: "u2", name: "Smash" }],
    ]);
    const result = selectPlayoffField({
      qualifiers: 2,
      resolveTeam: (id) => teams.get(id) ?? null,
      standings: [
        row("t1", 1, { subjectType: "team" }),
        row("t2", 2, { subjectType: "team" }),
      ],
    });
    expect(result.ok && result.value[0]).toEqual({
      label: "Dinkers",
      representativeUserId: "u1",
      seed: 1,
      subjectId: "t1",
      subjectType: "team",
      teamId: "t1",
    });
  });

  it("reports a seed conflict for a missing or shared captain", () => {
    const standings = [
      row("t1", 1, { subjectType: "team" }),
      row("t2", 2, { subjectType: "team" }),
    ];
    const noCaptain = selectPlayoffField({
      qualifiers: 2,
      resolveTeam: () => ({ captainUserId: null, name: "X" }),
      standings,
    });
    expect(!noCaptain.ok && noCaptain.code).toBe("SEED_CONFLICT");
    const shared = selectPlayoffField({
      qualifiers: 2,
      resolveTeam: () => ({ captainUserId: "u1", name: "X" }),
      standings,
    });
    expect(!shared.ok && shared.code).toBe("SEED_CONFLICT");
  });
});

describe("buildPlayoffEntrants", () => {
  it("keeps the supplied qualifier order and seeds teams through captains", () => {
    const teams = new Map([
      ["t2", { captainUserId: "u2", name: "B Team" }],
      ["t1", { captainUserId: "u1", name: "A Team" }],
    ]);
    const result = buildPlayoffEntrants({
      candidates: [
        { displayName: "t2", subjectId: "t2", subjectType: "team" },
        { displayName: "direct", subjectId: "u9", subjectType: "user" },
        { displayName: "t1", subjectId: "t1", subjectType: "team" },
      ],
      resolveTeam: (id) => teams.get(id) ?? null,
    });
    expect(result.ok && result.value).toEqual([
      {
        label: "B Team",
        representativeUserId: "u2",
        seed: 1,
        subjectId: "t2",
        subjectType: "team",
        teamId: "t2",
      },
      {
        label: "direct",
        representativeUserId: "u9",
        seed: 2,
        subjectId: "u9",
        subjectType: "user",
        teamId: null,
      },
      {
        label: "A Team",
        representativeUserId: "u1",
        seed: 3,
        subjectId: "t1",
        subjectType: "team",
        teamId: "t1",
      },
    ]);
  });
});

const entrants = (count: number): PlayoffEntrant[] =>
  Array.from({ length: count }, (_, index) => ({
    label: `Seed ${index + 1}`,
    representativeUserId: `u${index + 1}`,
    seed: index + 1,
    subjectId: `u${index + 1}`,
    subjectType: "user",
    teamId: null,
  }));

const build = (count: number) => {
  let id = 0;
  return buildSeededPlayoffBracket({
    courtLabels: ["Court 1"],
    createId: () => {
      id += 1;
      return `m${id}`;
    },
    entrants: entrants(count),
    eventId: "e1",
    now: new Date("2026-06-01T00:00:00.000Z"),
  });
};

describe("buildSeededPlayoffBracket", () => {
  it("seeds 1 v 8, 4 v 5, 2 v 7, 3 v 6 for 8 entrants", () => {
    const first = build(8).filter((match) => match.round === 1);
    expect(first.map((m) => [m.sideOneLabel, m.sideTwoLabel])).toEqual([
      ["Seed 1", "Seed 8"],
      ["Seed 4", "Seed 5"],
      ["Seed 2", "Seed 7"],
      ["Seed 3", "Seed 6"],
    ]);
  });

  it("gives the top seeds byes for 6 entrants", () => {
    const matches = build(6);
    const byes = matches.filter(
      (m) => m.round === 1 && m.playerTwoUserId === null
    );
    expect(byes.map((m) => m.playerOneUserId).toSorted()).toEqual(["u1", "u2"]);
    const second = matches.filter((m) => m.round === 2);
    expect(second.some((m) => m.sideOneLabel === "Seed 1")).toBe(true);
    expect(matches.filter((m) => m.round === 3)).toHaveLength(1);
  });

  it("leaves future slots unlabeled", () => {
    const final = build(4).find((m) => m.round === 2);
    expect(final?.sideOneLabel).toBeNull();
    expect(final?.sideTwoTeamId).toBeNull();
  });

  it("carries team ids through", () => {
    let id = 0;
    const matches = buildSeededPlayoffBracket({
      courtLabels: [],
      createId: () => {
        id += 1;
        return `m${id}`;
      },
      entrants: [
        { ...entrants(2)[0], teamId: "t1" } as PlayoffEntrant,
        { ...entrants(2)[1], teamId: "t2" } as PlayoffEntrant,
      ],
      eventId: "e1",
    });
    expect(matches[0]).toMatchObject({
      sideOneTeamId: "t1",
      sideTwoTeamId: "t2",
    });
  });
});
