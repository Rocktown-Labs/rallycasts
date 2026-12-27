import { describe, expect, it } from "vitest";

import { LADDER_DEFAULT_SORT, LEAGUE_DEFAULT_SORT } from "./presets";
import {
  computeLadderMoves,
  computePoolStandings,
  computeSeasonStandings,
  formatStepDelta,
  initialLadderStep,
  participationFor,
  placeNewcomerStep,
  poolQualifiers,
} from "./standings";
import type {
  ComputedStanding,
  LadderSessionMatchup,
  StandingsMatchup,
  StandingsSource,
} from "./standings";

const day = (n: number) => new Date(Date.UTC(2026, 0, n, 18));

const leagueSource = (
  overrides: Partial<StandingsSource> = {}
): StandingsSource => ({
  divisions: [],
  league: {
    containerType: "league",
    id: "l1",
    ladderRollingCap: 20,
    ladderStepFloor: 10,
    matchupType: "singles",
    participationGraceSessions: 0,
    participationMinPct: 50,
    sessionFormat: "social_rotate",
    standingsSort: LEAGUE_DEFAULT_SORT,
  },
  matchups: [],
  sessions: [],
  subjects: [],
  ...overrides,
});

let matchupId = 0;
const singles = (
  sessionId: string,
  sessionNumber: number,
  a: string,
  b: string,
  score: [number, number],
  overrides: Partial<StandingsMatchup> = {}
): StandingsMatchup => {
  matchupId += 1;
  return {
    completedAt: day(sessionNumber),
    divisionId: null,
    id: `m${matchupId}`,
    roundNumber: 1,
    sessionId,
    sessionNumber,
    sideALabel: null,
    sideAPlayers: [a],
    sideAPoints: score[0],
    sideATeamId: null,
    sideBLabel: null,
    sideBPlayers: [b],
    sideBPoints: score[1],
    sideBTeamId: null,
    status: "completed",
    winnerSide: score[0] > score[1] ? "a" : "b",
    ...overrides,
  };
};

const user = (subjectId: string, extra: object = {}) => ({
  displayName: subjectId.toUpperCase(),
  divisionId: null,
  subjectId,
  subjectType: "user" as const,
  ...extra,
});

const standingRow = (
  subjectId: string,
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
  rank: 1,
  sessionsEligible: 1,
  sessionsPlayed: 1,
  stepDelta: null,
  subjectId,
  subjectType: "team",
  winPct: 0,
  ...overrides,
});

describe("participationFor", () => {
  it("gives everyone 100% during the grace period", () => {
    expect(
      participationFor({
        graceSessions: 3,
        minPct: 50,
        sessionsHeld: 3,
        sessionsPlayed: 0,
      })
    ).toEqual({ eligible: true, participationPct: 100, sessionsEligible: 0 });
  });

  it("gates on the minimum after the grace period", () => {
    const below = participationFor({
      graceSessions: 2,
      minPct: 50,
      sessionsHeld: 6,
      sessionsPlayed: 1,
    });
    expect(below.participationPct).toBe(25);
    expect(below.eligible).toBe(false);
    const exact = participationFor({
      graceSessions: 2,
      minPct: 50,
      sessionsHeld: 6,
      sessionsPlayed: 2,
    });
    expect(exact.eligible).toBe(true);
  });

  it("caps at 100%", () => {
    expect(
      participationFor({
        graceSessions: 3,
        minPct: 50,
        sessionsHeld: 4,
        sessionsPlayed: 4,
      }).participationPct
    ).toBe(100);
  });
});

describe("computeSeasonStandings (league)", () => {
  const sessions = [1, 2, 3, 4].map((n) => ({
    divisionId: null,
    id: `s${n}`,
    scheduledAt: day(n),
    sessionNumber: n,
    status: "completed" as const,
  }));

  it("ranks by win %, then point diff, with the participation gate", () => {
    const standings = computeSeasonStandings(
      leagueSource({
        matchups: [
          singles("s1", 1, "a", "b", [11, 5]),
          singles("s2", 2, "a", "c", [11, 9]),
          singles("s3", 3, "b", "c", [11, 3]),
          singles("s4", 4, "b", "c", [11, 7]),
          singles("s1", 1, "d", "e", [11, 0]),
        ],
        sessions,
        subjects: ["a", "b", "c", "d", "e"].map((id) => user(id)),
      })
    );
    expect(standings.map((row) => row.subjectId)).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
    ]);
    const [a, b, , d] = standings;
    expect(a).toMatchObject({
      matchesWon: 2,
      pointDiff: 8,
      rank: 1,
      winPct: 1,
    });
    expect(b).toMatchObject({
      matchesLost: 1,
      matchesWon: 2,
      sessionsPlayed: 3,
    });
    // d won its only match but played 1 of 4 sessions.
    expect(d).toMatchObject({
      eligible: false,
      participationPct: 25,
      winPct: 1,
    });
  });

  const withActiveSecond: StandingsSource["sessions"] = sessions
    .slice(0, 2)
    .map((session) =>
      session.sessionNumber === 2 ? { ...session, status: "active" } : session
    );

  it("ignores void and active-session matchups by default", () => {
    const standings = computeSeasonStandings(
      leagueSource({
        matchups: [
          singles("s1", 1, "a", "b", [11, 5]),
          singles("s1", 1, "a", "b", [5, 11], { status: "void" }),
          singles("s2", 2, "b", "a", [11, 0]),
        ],
        sessions: withActiveSecond,
        subjects: [user("a"), user("b")],
      })
    );
    expect(standings[0]).toMatchObject({ matchesWon: 1, subjectId: "a" });

    const live = computeSeasonStandings(
      leagueSource({
        matchups: [
          singles("s1", 1, "a", "b", [11, 5]),
          singles("s2", 2, "b", "a", [11, 0]),
        ],
        sessions: withActiveSecond,
        subjects: [user("a"), user("b")],
      }),
      { includeActiveSession: true }
    );
    expect(live[0]).toMatchObject({ matchesWon: 1, subjectId: "b" });
  });

  it("counts a forfeit and a checked-in sit-out for attendance", () => {
    const standings = computeSeasonStandings(
      leagueSource({
        checkIns: [{ sessionId: "s2", status: "checked_in", userId: "c" }],
        matchups: [singles("s1", 1, "a", "c", [11, 0], { status: "forfeit" })],
        sessions: sessions.slice(0, 2),
        subjects: [user("a"), user("c")],
      })
    );
    const c = standings.find((row) => row.subjectId === "c");
    expect(c).toMatchObject({ matchesLost: 1, sessionsPlayed: 2 });
  });

  it("counts a sitting-out check-in as attendance but not a withdrawal", () => {
    const standings = computeSeasonStandings(
      leagueSource({
        checkIns: [
          { sessionId: "s2", status: "sitting_out", userId: "c" },
          { sessionId: "s2", status: "withdrawn", userId: "a" },
        ],
        matchups: [singles("s1", 1, "a", "c", [11, 5])],
        sessions: sessions.slice(0, 2),
        subjects: [user("a"), user("c")],
      })
    );
    const byId = new Map(standings.map((row) => [row.subjectId, row]));
    expect(byId.get("c")?.sessionsPlayed).toBe(2);
    expect(byId.get("a")?.sessionsPlayed).toBe(1);
  });

  it("ranks each division separately", () => {
    const standings = computeSeasonStandings(
      leagueSource({
        divisions: [
          { id: "d2", name: "3.0", sortOrder: 2 },
          { id: "d1", name: "4.0", sortOrder: 1 },
        ],
        matchups: [
          singles("s1", 1, "a", "b", [11, 5], { divisionId: "d1" }),
          singles("s1", 1, "c", "d", [11, 5], { divisionId: "d2" }),
        ],
        sessions: sessions.slice(0, 1),
        subjects: [
          user("c", { divisionId: "d2" }),
          user("a", { divisionId: "d1" }),
          user("d", { divisionId: "d2" }),
          user("b", { divisionId: "d1" }),
        ],
      })
    );
    expect(
      standings.map((row) => [row.divisionId, row.rank, row.subjectId])
    ).toEqual([
      ["d1", 1, "a"],
      ["d1", 2, "b"],
      ["d2", 1, "c"],
      ["d2", 2, "d"],
    ]);
  });

  it("credits team subjects through team ids", () => {
    const standings = computeSeasonStandings(
      leagueSource({
        matchups: [
          {
            ...singles("s1", 1, "u1", "u3", [11, 4]),
            sideAPlayers: ["u1", "u2"],
            sideATeamId: "t1",
            sideBPlayers: ["u3", "u4"],
            sideBTeamId: "t2",
          },
        ],
        sessions: sessions.slice(0, 1),
        subjects: [
          {
            displayName: "Smash",
            divisionId: null,
            subjectId: "t2",
            subjectType: "team",
          },
          {
            displayName: "Dinkers",
            divisionId: null,
            subjectId: "t1",
            subjectType: "team",
          },
        ],
      })
    );
    expect(standings.map((row) => [row.subjectId, row.matchesWon])).toEqual([
      ["t1", 1],
      ["t2", 0],
    ]);
  });
});

const poolStats = (overrides: Partial<ComputedStanding> = {}) => ({
  avgPointDiff: 0,
  matchesWon: 0,
  pointsFor: 0,
  winPct: 0,
  ...overrides,
});

describe("pool standings", () => {
  it("ranks by wins, winPct, avg point diff, points for, seed order, then id", () => {
    const standings = [
      standingRow("wins", poolStats({ matchesWon: 2, winPct: 0.5 })),
      standingRow("pct", poolStats({ matchesWon: 1, winPct: 0.75 })),
      standingRow(
        "diff",
        poolStats({ avgPointDiff: 5, matchesWon: 1, winPct: 0.5 })
      ),
      standingRow(
        "points",
        poolStats({
          avgPointDiff: 3,
          matchesWon: 1,
          pointsFor: 18,
          winPct: 0.5,
        })
      ),
      standingRow(
        "seed-late",
        poolStats({
          avgPointDiff: 3,
          matchesWon: 1,
          pointsFor: 15,
          winPct: 0.5,
        })
      ),
      standingRow(
        "seed-early",
        poolStats({
          avgPointDiff: 3,
          matchesWon: 1,
          pointsFor: 15,
          winPct: 0.5,
        })
      ),
    ];
    const pools = computePoolStandings({
      includeIneligible: false,
      pools: [
        { poolLabel: "Pool A", teamIds: standings.map((row) => row.subjectId) },
      ],
      seedOrder: ["seed-early", "pct", "wins", "diff", "points", "seed-late"],
      standings,
    });
    expect(
      pools[0]?.rows.map((row) => [row.subjectId, row.rankInPool])
    ).toEqual([
      ["wins", 1],
      ["pct", 2],
      ["diff", 3],
      ["points", 4],
      ["seed-early", 5],
      ["seed-late", 6],
    ]);
  });

  it("excludes ineligible teams without promoting lower teams", () => {
    const standings = [
      standingRow("a", poolStats({ matchesWon: 3 })),
      standingRow("b", poolStats({ matchesWon: 2 })),
      standingRow("c", poolStats({ matchesWon: 1 })),
      standingRow("d", poolStats({ matchesWon: 0 })),
    ];
    const pools = [{ poolLabel: "Pool A", teamIds: ["a", "b", "c", "d"] }];
    const ineligible = [
      ...standings.slice(0, 1).map((row) => ({ ...row, eligible: false })),
      ...standings.slice(1),
    ];
    const rows = computePoolStandings({
      includeIneligible: false,
      pools,
      seedOrder: ["a", "b", "c", "d"],
      standings: ineligible,
    });
    expect(rows[0]?.rows.map((row) => [row.subjectId, row.rankInPool])).toEqual(
      [
        ["b", 2],
        ["c", 3],
        ["d", 4],
      ]
    );
    const included = computePoolStandings({
      includeIneligible: true,
      pools,
      seedOrder: ["a", "b", "c", "d"],
      standings: ineligible,
    });
    expect(included[0]?.rows[0]).toMatchObject({
      eligible: false,
      rankInPool: 1,
      subjectId: "a",
    });
    const qualified = poolQualifiers({
      includeIneligible: false,
      perPool: 2,
      pools,
      seedOrder: ["a", "b", "c", "d"],
      standings: ineligible,
    });
    expect(!qualified.ok && qualified.code).toBe("NOT_ENOUGH_ELIGIBLE");
    const smaller = poolQualifiers({
      includeIneligible: false,
      perPool: 3,
      pools,
      seedOrder: ["a", "b", "c", "d"],
      standings: ineligible,
    });
    expect(smaller.ok && smaller.qualifiers).toEqual([
      { poolLabel: "Pool A", rankInPool: 2, subjectId: "b" },
      { poolLabel: "Pool A", rankInPool: 3, subjectId: "c" },
    ]);
  });

  it("orders all pool winners first, then runners-up, ties across pools deterministically", () => {
    const standings = [
      standingRow(
        "a1",
        poolStats({ avgPointDiff: 4, matchesWon: 2, pointsFor: 20, winPct: 1 })
      ),
      standingRow(
        "a2",
        poolStats({
          avgPointDiff: 2,
          matchesWon: 1,
          pointsFor: 12,
          winPct: 0.5,
        })
      ),
      // Fewer wins than a1, but cross-pool tiers sort by winPct first.
      standingRow(
        "b1",
        poolStats({ avgPointDiff: 4, matchesWon: 1, pointsFor: 20, winPct: 1 })
      ),
      standingRow(
        "b2",
        poolStats({
          avgPointDiff: 3,
          matchesWon: 1,
          pointsFor: 15,
          winPct: 0.5,
        })
      ),
    ];
    const result = poolQualifiers({
      includeIneligible: false,
      perPool: 2,
      pools: [
        { poolLabel: "Pool A", teamIds: ["a1", "a2"] },
        { poolLabel: "Pool B", teamIds: ["b1", "b2"] },
      ],
      seedOrder: ["b1", "a1", "a2", "b2"],
      standings,
    });
    expect(result.ok && result.qualifiers).toEqual([
      { poolLabel: "Pool B", rankInPool: 1, subjectId: "b1" },
      { poolLabel: "Pool A", rankInPool: 1, subjectId: "a1" },
      { poolLabel: "Pool B", rankInPool: 2, subjectId: "b2" },
      { poolLabel: "Pool A", rankInPool: 2, subjectId: "a2" },
    ]);
    expect(result.ok && result.totalQualifiers).toBe(4);
  });

  it("rejects invalid perPool and fields over 64 qualifiers", () => {
    const standings = [
      standingRow("a", poolStats({ matchesWon: 1 })),
      standingRow("b", poolStats({ matchesWon: 0 })),
    ];
    const pools = [{ poolLabel: "Pool A", teamIds: ["a", "b"] }];
    const invalid = poolQualifiers({
      includeIneligible: false,
      perPool: 9,
      pools,
      seedOrder: ["a", "b"],
      standings,
    });
    expect(!invalid.ok && invalid.code).toBe("PER_POOL_INVALID");
    const bigPools = Array.from({ length: 9 }, (_pool, poolIndex) => ({
      poolLabel: `Pool ${poolIndex + 1}`,
      teamIds: Array.from(
        { length: 8 },
        (_team, teamIndex) => `p${poolIndex}t${teamIndex}`
      ),
    }));
    const bigStandings = bigPools.flatMap((pool) =>
      pool.teamIds.map((subjectId, index) =>
        standingRow(subjectId, poolStats({ matchesWon: 8 - index }))
      )
    );
    const tooMany = poolQualifiers({
      includeIneligible: false,
      perPool: 8,
      pools: bigPools,
      seedOrder: bigStandings.map((row) => row.subjectId),
      standings: bigStandings,
    });
    expect(!tooMany.ok && tooMany.code).toBe("TOO_MANY_QUALIFIERS");
  });
});

const ladder = (overrides: Partial<StandingsSource> = {}) =>
  leagueSource({
    league: {
      ...leagueSource().league,
      containerType: "ladder",
      ladderRollingCap: 2,
      sessionFormat: "up_down_ladder",
      standingsSort: LADDER_DEFAULT_SORT,
    },
    ...overrides,
  });

describe("computeSeasonStandings (ladder)", () => {
  it("sorts by Step and shares Steps between players", () => {
    const standings = computeSeasonStandings(
      ladder({
        subjects: [
          user("a", { ladderStep: 3 }),
          user("b", { ladderStep: 1 }),
          user("c", { ladderStep: 3, previousStep: 4, stepDelta: 1 }),
        ],
      })
    );
    expect(standings.map((row) => [row.subjectId, row.ladderStep])).toEqual([
      ["b", 1],
      ["a", 3],
      ["c", 3],
    ]);
    expect(standings[2]).toMatchObject({ previousStep: 4, stepDelta: 1 });
  });

  it("spreads a brand-new ladder across 1..floor by rating", () => {
    const standings = computeSeasonStandings(
      ladder({
        subjects: [
          user("low", { rating: 3 }),
          user("top", { rating: 5 }),
          user("mid", { rating: 4 }),
          user("bottom", { rating: 2 }),
        ],
      })
    );
    expect(
      Object.fromEntries(
        standings.map((row) => [row.subjectId, row.ladderStep])
      )
    ).toEqual({ bottom: 8, low: 6, mid: 3, top: 1 });
  });

  it("places newcomers at the median Step", () => {
    const standings = computeSeasonStandings(
      ladder({
        subjects: [
          user("a", { ladderStep: 2 }),
          user("b", { ladderStep: 4 }),
          user("c", { ladderStep: 9 }),
          user("new"),
        ],
      })
    );
    expect(standings.find((row) => row.subjectId === "new")?.ladderStep).toBe(
      4
    );
  });

  it("only counts the most recent sessions toward stats", () => {
    const sessions = [1, 2, 3].map((n) => ({
      divisionId: null,
      id: `s${n}`,
      scheduledAt: day(n),
      sessionNumber: n,
      status: "completed" as const,
    }));
    const standings = computeSeasonStandings(
      ladder({
        matchups: [
          singles("s1", 1, "a", "b", [11, 0]),
          singles("s2", 2, "b", "a", [11, 9]),
          singles("s3", 3, "b", "a", [11, 9]),
        ],
        sessions,
        subjects: [user("a", { ladderStep: 1 }), user("b", { ladderStep: 1 })],
      })
    );
    const a = standings.find((row) => row.subjectId === "a");
    expect(a).toMatchObject({
      matchesLost: 2,
      matchesWon: 0,
      sessionsPlayed: 3,
    });
    expect(a?.lastPlayedAt).toEqual(day(3));
  });
});

describe("ladder Steps", () => {
  it("spreads an initial ladder across 1..floor", () => {
    const steps = Array.from({ length: 20 }, (_, seedIndex) =>
      initialLadderStep({ floor: 10, seedIndex, total: 20 })
    );
    expect(steps[0]).toBe(1);
    expect(steps.at(-1)).toBe(10);
    expect(new Set(steps).size).toBe(10);
  });

  it("puts a newcomer at the rounded median, clamped", () => {
    expect(placeNewcomerStep({ existingSteps: [1, 2, 6], floor: 10 })).toBe(2);
    expect(placeNewcomerStep({ existingSteps: [1, 2, 5, 6], floor: 10 })).toBe(
      4
    );
    expect(placeNewcomerStep({ existingSteps: [3], floor: 10 })).toBe(10);
    expect(placeNewcomerStep({ existingSteps: [12, 14], floor: 10 })).toBe(10);
  });
});

const game = (
  sideA: string[],
  sideB: string[],
  points: [number, number]
): LadderSessionMatchup => ({
  sideAPlayers: sideA,
  sideAPoints: points[0],
  sideBPlayers: sideB,
  sideBPoints: points[1],
  status: "completed",
  winnerSide: points[0] > points[1] ? "a" : "b",
});

describe("computeLadderMoves", () => {
  // Pod order: a, b, c, d. Rotation: ab v cd, ac v bd, ad v bc.
  const pod = { memberUserIds: ["a", "b", "c", "d"], podIndex: 0 };
  it("moves the top 2 up and the bottom 2 down one Step", () => {
    const moves = computeLadderMoves({
      currentSteps: { a: 4, b: 4, c: 4, d: 4 },
      pods: [pod],
      sessionMatchups: [
        game(["a", "b"], ["c", "d"], [11, 3]),
        game(["a", "c"], ["b", "d"], [11, 5]),
        game(["a", "d"], ["b", "c"], [11, 9]),
      ],
      stepFloor: 10,
    });
    expect(
      moves.map((m) => [m.userId, m.finishRank, m.toStep, m.delta])
    ).toEqual([
      ["a", 1, 3, 1],
      ["b", 2, 3, 1],
      ["c", 3, 5, -1],
      ["d", 4, 5, -1],
    ]);
    expect(moves.every((m) => m.reason === "up_down_move")).toBe(true);
  });

  it("clamps at Step 1 and the floor", () => {
    const moves = computeLadderMoves({
      currentSteps: { a: 1, b: 1, c: 10, d: 10 },
      pods: [pod],
      sessionMatchups: [
        game(["a", "b"], ["c", "d"], [11, 3]),
        game(["a", "c"], ["b", "d"], [11, 5]),
        game(["a", "d"], ["b", "c"], [11, 9]),
      ],
      stepFloor: 10,
    });
    expect(moves.map((m) => m.toStep)).toEqual([1, 1, 10, 10]);
    expect(moves.map((m) => m.delta)).toEqual([0, 0, 0, 0]);
  });

  it("breaks a tie on wins and point diff by head-to-head", () => {
    const singlesPod = { memberUserIds: ["x", "y"], podIndex: 1 };
    const moves = computeLadderMoves({
      currentSteps: { x: 2, y: 3 },
      pods: [singlesPod],
      sessionMatchups: [
        game(["y"], ["x"], [11, 9]),
        game(["x"], ["y"], [11, 9]),
      ],
      stepFloor: 10,
    });
    // 1-1 and +0 each; head-to-head is 1-1 too, so the better Step wins.
    expect(moves.map((m) => m.userId)).toEqual(["x", "y"]);

    const swept = computeLadderMoves({
      currentSteps: { x: 2, y: 3 },
      pods: [singlesPod],
      sessionMatchups: [game(["y"], ["x"], [11, 9])],
      stepFloor: 10,
    });
    expect(swept.map((m) => [m.userId, m.toStep])).toEqual([
      ["y", 2],
      ["x", 3],
    ]);
  });

  it("holds a pod where someone didn't play", () => {
    const moves = computeLadderMoves({
      currentSteps: { a: 4, b: 4, c: 4, d: 4 },
      pods: [pod],
      sessionMatchups: [],
      stepFloor: 10,
    });
    expect(
      moves.every((m) => m.reason === "hold_incomplete" && m.delta === 0)
    ).toBe(true);
    const forced = computeLadderMoves({
      currentSteps: { a: 4, b: 4, c: 4, d: 4 },
      forceIncomplete: true,
      pods: [pod],
      sessionMatchups: [game(["a", "b"], ["c", "d"], [11, 3])],
      stepFloor: 10,
    });
    expect(forced.filter((m) => m.toStep === 3)).toHaveLength(2);
  });

  it("ignores void games and games with outsiders", () => {
    const moves = computeLadderMoves({
      currentSteps: { a: 4, b: 4, c: 4, d: 4 },
      pods: [pod],
      sessionMatchups: [
        { ...game(["a", "b"], ["c", "d"], [11, 3]), status: "void" },
        game(["a", "z"], ["c", "d"], [11, 3]),
      ],
      stepFloor: 10,
    });
    expect(moves.every((m) => m.reason === "hold_incomplete")).toBe(true);
  });
});

describe("formatStepDelta", () => {
  it("formats a climb, a drop, and a hold", () => {
    expect(formatStepDelta({ fromStep: 4, toStep: 2 })).toEqual({
      delta: 2,
      direction: "up",
      text: "Step 4 → Step 2 (+2)",
    });
    expect(formatStepDelta({ fromStep: 4, toStep: 6 })).toEqual({
      delta: -2,
      direction: "down",
      text: "Step 4 → Step 6 (-2)",
    });
    expect(formatStepDelta({ fromStep: 4, toStep: 4 }).text).toBe(
      "Step 4 (held)"
    );
    expect(formatStepDelta({ fromStep: 4, held: true, toStep: 3 })).toEqual({
      delta: 0,
      direction: "held",
      text: "Step 4 (held)",
    });
  });
});
