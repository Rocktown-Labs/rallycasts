import { describe, expect, it } from "vitest";

import {
  circlePairs,
  detectSeedSource,
  generateFixedShuffleRound,
  generatePoolPlayRound,
  generateRound,
  generateSocialRotateRound,
  generateUpDownLadderRound,
  poolCount,
  poolLabel,
  snakePools,
} from "./generators";
import { pairKey } from "./roster";
import type {
  GeneratedSessionRound,
  MatchupType,
  Participant,
  ResolvedTeam,
  RoundGeneratorInput,
  SessionFormat,
  SessionPlanState,
} from "./types";

const SIZES = [4, 5, 7, 10, 13, 16, 31, 32, 64, 128, 129];

const players = (count: number, extra: Partial<Participant> = {}) =>
  Array.from({ length: count }, (_, index): Participant => ({
    checkedIn: true,
    displayName: `Player ${String(index + 1).padStart(3, "0")}`,
    rating: 5 - index / 100,
    userId: `u${String(index + 1).padStart(3, "0")}`,
    ...extra,
  }));

const teams = (count: number): ResolvedTeam[] =>
  Array.from({ length: count }, (_, index) => {
    const id = String(index + 1).padStart(3, "0");
    return {
      name: `Team ${id}`,
      seedRank: index + 1,
      slots: [
        {
          displayName: `A${id}`,
          teamId: `t${id}`,
          teamName: `Team ${id}`,
          userId: `a${id}`,
        },
        {
          displayName: `B${id}`,
          teamId: `t${id}`,
          teamName: `Team ${id}`,
          userId: `b${id}`,
        },
      ],
      teamId: `t${id}`,
    };
  });

const input = (
  sessionFormat: SessionFormat,
  overrides: Partial<RoundGeneratorInput> = {},
  league: Partial<RoundGeneratorInput["league"]> = {}
): RoundGeneratorInput => ({
  league: {
    courtLabels: ["Court 1", "Court 2", "Court 3"],
    id: "league-1",
    matchupType: "doubles" as MatchupType,
    maxUnits: 512,
    poolSize: 4,
    roundsPerNight: 4,
    sessionFormat,
    ...league,
  },
  participants: [],
  previousState: null,
  roundNumber: 1,
  ...overrides,
});

const unwrap = (
  result: ReturnType<typeof generateSocialRotateRound>
): GeneratedSessionRound => {
  if (!result.ok) {
    throw new Error(`${result.code}: ${result.message}`);
  }
  return result.value;
};

/** Runs `rounds` consecutive rounds, threading the plan state. */
const runRounds = (
  base: RoundGeneratorInput,
  rounds: number
): GeneratedSessionRound[] => {
  const out: GeneratedSessionRound[] = [];
  let previousState: SessionPlanState | null = null;
  for (let roundNumber = 1; roundNumber <= rounds; roundNumber += 1) {
    const round = unwrap(
      generateRound({ ...base, previousState, roundNumber })
    );
    out.push(round);
    ({ planState: previousState } = round);
  }
  return out;
};

const userIdsIn = (round: GeneratedSessionRound) => [
  ...round.matchups.flatMap((m) =>
    [...m.sideA, ...m.sideB].map((s) => s.userId)
  ),
  ...round.byes.map((bye) => bye.userId),
];

describe("shared generator rules", () => {
  it("picks the seed source from the data", () => {
    expect(detectSeedSource(players(4))).toBe("rating");
    expect(detectSeedSource(players(4, { seedIndex: 0 }))).toBe("seed");
    expect(detectSeedSource(players(4, { standingRank: 1 }))).toBe("standing");
    expect(detectSeedSource(players(4, { ladderStep: 3 }))).toBe("standing");
  });

  it.each(["social_rotate", "up_down_ladder"] as const)(
    "%s rejects a bad round, a duplicate, and too many rounds",
    (format) => {
      const zero = generateRound(
        input(format, { participants: players(8), roundNumber: 0 })
      );
      expect(!zero.ok && zero.code).toBe("VALIDATION_ERROR");
      const dupes = generateRound(
        input(format, { participants: [...players(4), ...players(1)] })
      );
      expect(!dupes.ok && dupes.code).toBe("VALIDATION_ERROR");
      const tooMany = generateRound(
        input(format, { participants: players(8), roundNumber: 5 })
      );
      expect(!tooMany.ok && tooMany.code).toBe("ROUNDS_EXHAUSTED");
    }
  );

  it.each([
    "social_rotate",
    "up_down_ladder",
    "fixed_shuffle",
    "pool_play",
  ] as const)("%s is deterministic", (format) => {
    const base = input(format, { participants: players(13), teams: teams(13) });
    expect(runRounds(base, 3)).toEqual(runRounds(base, 3));
  });

  it("circlePairs meets everyone once over a full rotation", () => {
    for (const count of [2, 3, 4, 5, 8, 9]) {
      const ids = Array.from({ length: count }, (_, i) => `x${i}`);
      const rounds = count % 2 === 0 ? count - 1 : count;
      const seen = new Set<string>();
      for (let r = 0; r < rounds; r += 1) {
        for (const [a, b] of circlePairs(ids, r)) {
          if (a !== "__bye__" && b !== "__bye__") {
            const key = pairKey(a, b);
            expect(seen.has(key)).toBe(false);
            seen.add(key);
          }
        }
      }
      expect(seen.size).toBe((count * (count - 1)) / 2);
    }
  });
});

const distinctPairs = (
  rounds: GeneratedSessionRound[],
  side: "partner" | "opponent"
) =>
  new Set(
    rounds.flatMap((round) =>
      round.matchups.flatMap((m) =>
        side === "partner"
          ? [m.sideA, m.sideB].map((s) =>
              pairKey(s[0]?.userId ?? "", s[1]?.userId ?? "")
            )
          : [pairKey(m.sideA[0]?.userId ?? "", m.sideB[0]?.userId ?? "")]
      )
    )
  ).size;

describe("Social Rotate", () => {
  it.each([
    ["doubles", "partner"],
    ["singles", "opponent"],
  ] as const)("5 %s players meet all 10 pairs in 5 rounds", (type, side) => {
    const rounds = runRounds(
      input(
        "social_rotate",
        { participants: players(5) },
        { matchupType: type, roundsPerNight: 5 }
      ),
      5
    );
    expect(distinctPairs(rounds, side)).toBe(10);
  });

  it("regenerating a round does not double-count it", () => {
    const base = input("social_rotate", { participants: players(10) });
    const [first] = runRounds(base, 1);
    const again = (state: SessionPlanState | null) =>
      unwrap(generateRound({ ...base, previousState: state, roundNumber: 2 }));
    const once = again(first?.planState ?? null);
    const twice = again(once.planState);
    expect(twice.planState.roundCounters).toEqual(once.planState.roundCounters);
  });

  it.each(SIZES)(
    "doubles: %i players fill courts and rotate sit-outs",
    (count) => {
      const rounds = runRounds(
        input("social_rotate", { participants: players(count) }),
        4
      );
      for (const round of rounds) {
        expect(round.matchups).toHaveLength(Math.floor(count / 4));
        expect(round.byes).toHaveLength(count % 4);
        expect(round.byes.every((bye) => bye.reason === "sit_out")).toBe(true);
        const ids = userIdsIn(round);
        expect(ids).toHaveLength(count);
        expect(new Set(ids).size).toBe(count);
        for (const matchup of round.matchups) {
          expect(matchup.sideA).toHaveLength(2);
          expect(matchup.sideB).toHaveLength(2);
          expect(matchup.sideALabel).toContain(" / ");
        }
      }
      // Nobody sits twice before everyone has sat once.
      const sat = rounds.flatMap((round) =>
        round.byes.map((bye) => bye.userId)
      );
      const satOnce = Math.min(count, sat.length);
      expect(new Set(sat.slice(0, satOnce)).size).toBe(satOnce);
    }
  );

  it.each(SIZES)("singles: %i players", (count) => {
    const [round] = runRounds(
      input(
        "social_rotate",
        { participants: players(count) },
        { matchupType: "singles" }
      ),
      1
    );
    expect(round?.matchups).toHaveLength(Math.floor(count / 2));
    expect(round?.byes).toHaveLength(count % 2);
  });

  it("gives 8 players new partners for 4 rounds", () => {
    const rounds = runRounds(
      input("social_rotate", { participants: players(8) }),
      4
    );
    const partners = rounds.flatMap((round) =>
      round.matchups.flatMap((m) =>
        [m.sideA, m.sideB].map((side) =>
          pairKey(side[0]?.userId ?? "", side[1]?.userId ?? "")
        )
      )
    );
    expect(partners).toHaveLength(16);
    expect(new Set(partners).size).toBe(16);
  });

  it("rotates every sit-out once for 5 players over 5 rounds", () => {
    const rounds = runRounds(
      input(
        "social_rotate",
        { participants: players(5) },
        { roundsPerNight: 5 }
      ),
      5
    );
    const sat = rounds.map((round) => round.byes[0]?.userId);
    expect(new Set(sat).size).toBe(5);
  });

  it("assigns court labels in order and reuses them past the list", () => {
    const [round] = runRounds(
      input("social_rotate", { participants: players(16) }),
      1
    );
    expect(round?.matchups.map((m) => m.courtLabel)).toEqual([
      "Court 1",
      "Court 2",
      "Court 3",
      "Court 1",
    ]);
  });

  it("needs 4 doubles players or 2 singles players", () => {
    const doubles = generateSocialRotateRound(
      input("social_rotate", { participants: players(3) })
    );
    expect(!doubles.ok && doubles.code).toBe("NOT_ENOUGH_PLAYERS");
    const singles = generateSocialRotateRound(
      input(
        "social_rotate",
        { participants: players(1) },
        { matchupType: "singles" }
      )
    );
    expect(!singles.ok && singles.code).toBe("NOT_ENOUGH_PLAYERS");
  });

  it("keeps history in the plan state", () => {
    const [, second] = runRounds(
      input("social_rotate", { participants: players(8) }),
      2
    );
    expect(second?.planState.partnerHistory).toHaveLength(8);
    expect(second?.planState.roundCounters?.u001).toBe(2);
  });
});

describe("Up & Down Ladder", () => {
  it.each(SIZES)("%i players: pods of 4, extras sit out", (count) => {
    const [round] = runRounds(
      input(
        "up_down_ladder",
        { participants: players(count) },
        { roundsPerNight: 3 }
      ),
      1
    );
    expect(round?.matchups).toHaveLength(Math.floor(count / 4));
    expect(round?.byes).toHaveLength(count % 4);
    expect(round?.planState.lockedPods).toHaveLength(Math.floor(count / 4));
    expect(new Set(userIdsIn(round as GeneratedSessionRound)).size).toBe(count);
  });

  it("groups players by Step and rotates partners over 3 rounds", () => {
    const participants = players(8).map((p, index) => ({
      ...p,
      ladderStep: 8 - index,
    }));
    const rounds = runRounds(
      input("up_down_ladder", { participants }, { roundsPerNight: 3 }),
      3
    );
    const topPod = rounds[0]?.planState.lockedPods?.[0]?.memberIds;
    expect(topPod).toEqual(["u008", "u007", "u006", "u005"]);
    const partners = rounds.flatMap((round) =>
      round.matchups
        .filter((m) => m.poolLabel === "Pod 1")
        .flatMap((m) =>
          [m.sideA, m.sideB].map((side) =>
            pairKey(side[0]?.userId ?? "", side[1]?.userId ?? "")
          )
        )
    );
    expect(new Set(partners).size).toBe(6);
  });

  it("places newcomers at the median Step", () => {
    const participants = [
      ...players(4).map((p, index) => ({ ...p, ladderStep: index + 1 })),
      ...players(8)
        .slice(4)
        .map((p) => ({ ...p, ladderStep: null })),
    ];
    const [round] = runRounds(
      input(
        "up_down_ladder",
        { ladderStepFloor: 10, participants },
        { roundsPerNight: 3 }
      ),
      1
    );
    // Steps 1,2,3,4 then four newcomers at median 3 (rounded 2.5).
    expect(round?.planState.lockedPods?.[0]?.memberIds).toEqual([
      "u001",
      "u002",
      "u003",
      "u005",
    ]);
  });

  it("holds a pod with a missing player and benches late arrivals", () => {
    const [first] = runRounds(
      input(
        "up_down_ladder",
        { participants: players(8) },
        { roundsPerNight: 3 }
      ),
      1
    );
    const second = unwrap(
      generateUpDownLadderRound(
        input(
          "up_down_ladder",
          {
            participants: [
              ...players(8).filter((p) => p.userId !== "u008"),
              ...players(9).slice(8),
            ],
            previousState: first?.planState ?? null,
            roundNumber: 2,
          },
          { roundsPerNight: 3 }
        )
      )
    );
    expect(second.matchups).toHaveLength(1);
    expect(
      second.byes
        .filter((bye) => bye.reason === "pod_incomplete")
        .map((b) => b.userId)
    ).toEqual(["u005", "u006", "u007"]);
    expect(second.byes.find((bye) => bye.userId === "u009")?.reason).toBe(
      "not_in_pod"
    );
  });

  it("plays singles pods of 2", () => {
    const [round] = runRounds(
      input(
        "up_down_ladder",
        { participants: players(5) },
        { matchupType: "singles", roundsPerNight: 1 }
      ),
      1
    );
    expect(round?.matchups).toHaveLength(2);
    expect(round?.matchups[0]?.sideA).toHaveLength(1);
    expect(round?.byes).toHaveLength(1);
  });

  it("needs a full pod", () => {
    const result = generateUpDownLadderRound(
      input("up_down_ladder", { participants: players(3) })
    );
    expect(!result.ok && result.code).toBe("NOT_ENOUGH_PLAYERS");
  });
});

describe("Fixed Teams", () => {
  it.each(SIZES)("%i teams: every team plays or has a bye", (count) => {
    const [round] = runRounds(
      input("fixed_shuffle", { teams: teams(count) }),
      1
    );
    expect(round?.matchups).toHaveLength(Math.floor(count / 2));
    const byeTeams = new Set(round?.byes.map((bye) => bye.teamId));
    expect(byeTeams.size).toBe(count % 2);
    expect(round?.byes.every((bye) => bye.reason === "odd_count")).toBe(true);
    expect(round?.matchups[0]?.sideALabel).toMatch(/^Team /u);
  });

  it("meets every other team once over a season", () => {
    const count = 6;
    const seen: string[] = [];
    for (let session = 1; session <= 5; session += 1) {
      const result = unwrap(
        generateFixedShuffleRound(
          input(
            "fixed_shuffle",
            { sessionNumber: session, teams: teams(count) },
            { roundsPerNight: 1 }
          )
        )
      );
      for (const m of result.matchups) {
        seen.push(pairKey(m.sideA[0]?.teamId ?? "", m.sideB[0]?.teamId ?? ""));
      }
    }
    expect(new Set(seen).size).toBe(15);
  });

  it("needs 2 teams", () => {
    const result = generateFixedShuffleRound(
      input("fixed_shuffle", { teams: teams(1) })
    );
    expect(!result.ok && result.code).toBe("NOT_ENOUGH_PLAYERS");
  });
});

describe("Pool Play", () => {
  it("snake-seeds pools", () => {
    expect(snakePools(["1", "2", "3", "4", "5", "6", "7", "8"], 2)).toEqual([
      { poolLabel: "Pool A", teamIds: ["1", "4", "5", "8"] },
      { poolLabel: "Pool B", teamIds: ["2", "3", "6", "7"] },
    ]);
    expect(poolLabel(26)).toBe("Pool AA");
    expect(poolCount(4, 4)).toBe(1);
    expect(poolCount(5, 4)).toBe(2);
    expect(poolCount(3, 6)).toBe(1);
  });

  it.each(SIZES)("%i teams: every team plays or has a bye", (count) => {
    const [round] = runRounds(input("pool_play", { teams: teams(count) }), 1);
    const pools = round?.planState.pools ?? [];
    expect(pools).toHaveLength(poolCount(count, 4));
    expect(pools.flatMap((pool) => pool.teamIds)).toHaveLength(count);
    const played =
      round?.matchups.flatMap((m) => [
        m.sideA[0]?.teamId,
        m.sideB[0]?.teamId,
      ]) ?? [];
    const byes = new Set(round?.byes.map((bye) => bye.teamId));
    expect(played.length + byes.size).toBe(count);
    expect(round?.matchups.every((m) => m.poolLabel?.startsWith("Pool "))).toBe(
      true
    );
  });

  it("plays a full round robin in each pool", () => {
    const rounds = runRounds(
      input("pool_play", { teams: teams(8) }, { roundsPerNight: 3 }),
      3
    );
    const pairs = rounds.flatMap((round) =>
      round.matchups.map((m) =>
        pairKey(m.sideA[0]?.teamId ?? "", m.sideB[0]?.teamId ?? "")
      )
    );
    expect(new Set(pairs).size).toBe(12);
    const fourth = generatePoolPlayRound(
      input(
        "pool_play",
        {
          previousState: rounds[2]?.planState ?? null,
          roundNumber: 4,
          teams: teams(8),
        },
        { roundsPerNight: 3 }
      )
    );
    expect(!fourth.ok && fourth.code).toBe("ROUNDS_EXHAUSTED");
  });

  it("gives pool_complete byes once a small pool has finished", () => {
    const rounds = runRounds(input("pool_play", { teams: teams(5) }), 2);
    const sizes = rounds[0]?.planState.pools?.map((p) => p.teamIds.length);
    expect(sizes).toEqual([3, 2]);
    const smallPool = new Set(rounds[0]?.planState.pools?.[1]?.teamIds);
    const idle = (rounds[1]?.byes ?? []).filter(
      (bye) => bye.reason === "pool_complete"
    );
    expect(new Set(idle.map((bye) => bye.teamId))).toEqual(smallPool);
  });

  it("gives a bye when the opponent can't field a side", () => {
    const [first] = runRounds(input("pool_play", { teams: teams(4) }), 1);
    const second = unwrap(
      generatePoolPlayRound(
        input("pool_play", {
          previousState: first?.planState ?? null,
          roundNumber: 2,
          teams: teams(4).filter((team) => team.teamId !== "t004"),
        })
      )
    );
    expect(second.matchups).toHaveLength(1);
    expect(new Set(second.byes.map((bye) => bye.reason))).toEqual(
      new Set(["opponent_unavailable"])
    );
  });
});
