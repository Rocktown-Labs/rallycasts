import { sideLabel } from "./labels";
import { DEFAULT_LADDER_STEP_FLOOR } from "./presets";
import { pairKey } from "./roster";
import { byeCounts, mergePlanState, rewindPlanState } from "./session-state";
import { initialLadderStep, placeNewcomerStep } from "./standings";
import { fail, ok } from "./types";
import type {
  ByeReason,
  DomainResult,
  GeneratedBye,
  GeneratedMatchup,
  GeneratedSessionRound,
  Participant,
  ResolvedTeam,
  RoundGenerator,
  RoundGeneratorInput,
  SeedSource,
  SessionFormat,
  SessionPlanState,
  SideSlot,
} from "./types";

/**
 * Round generators for the four session presets. All of them are
 * deterministic: the same input always produces the same round. Nothing
 * here reads the clock or `Math.random`.
 *
 * The caller passes `previousState` as it was before this round, and
 * stores the returned `planState` once the round is saved.
 */

export { mergePlanState } from "./session-state";

const BYE_SENTINEL = "__bye__";
const DOUBLES_POD = 4;
const SINGLES_POD = 2;
const MISSING_SEED = 9999;
const POOL_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** Ladder pod partner rotation: every player partners every other once. */
const LADDER_DOUBLES_PAIRINGS: [[number, number], [number, number]][] = [
  [
    [0, 1],
    [2, 3],
  ],
  [
    [0, 2],
    [1, 3],
  ],
  [
    [0, 3],
    [1, 2],
  ],
];

const courtFor = (courtLabels: string[], index: number) =>
  courtLabels.length > 0
    ? (courtLabels[index % courtLabels.length] ?? null)
    : null;

/** Small stable string hash, only used to break exact ties. */
const HASH_MODULUS = 2_147_483_647;
const HASH_MULTIPLIER = 48_271;
const tieHash = (seed: string, id: string) => {
  let hash = 1;
  for (const char of `${seed}:${id}`) {
    hash =
      ((hash + (char.codePointAt(0) ?? 0)) * HASH_MULTIPLIER) % HASH_MODULUS;
  }
  return hash;
};

export const detectSeedSource = (participants: Participant[]): SeedSource => {
  if (
    participants.some(
      (participant) =>
        (participant.ladderStep ?? null) !== null ||
        (participant.standingRank ?? null) !== null
    )
  ) {
    return "standing";
  }
  if (participants.some((participant) => participant.seedIndex !== undefined)) {
    return "seed";
  }
  return "rating";
};

const compareParticipants =
  (source: SeedSource) =>
  (a: Participant, b: Participant): number => {
    let diff = 0;
    if (source === "standing") {
      diff =
        (a.ladderStep ?? a.standingRank ?? MISSING_SEED) -
        (b.ladderStep ?? b.standingRank ?? MISSING_SEED);
    } else if (source === "seed") {
      diff = (a.seedIndex ?? MISSING_SEED) - (b.seedIndex ?? MISSING_SEED);
    }
    if (diff === 0) {
      diff = (b.rating ?? -MISSING_SEED) - (a.rating ?? -MISSING_SEED);
    }
    return (
      diff ||
      a.displayName.localeCompare(b.displayName) ||
      a.userId.localeCompare(b.userId)
    );
  };

/** Participants strongest-first for the given seed source. */
export const orderParticipants = (
  participants: Participant[],
  source: SeedSource
): Participant[] => participants.toSorted(compareParticipants(source));

const slotFor = (participant: Participant): SideSlot => ({
  displayName: participant.displayName,
  userId: participant.userId,
});

const byeFor = (
  participant: Participant,
  roundNumber: number,
  reason: ByeReason
): GeneratedBye => ({
  displayName: participant.displayName,
  reason,
  roundNumber,
  userId: participant.userId,
});

const teamByes = (
  team: ResolvedTeam,
  roundNumber: number,
  reason: ByeReason
): GeneratedBye[] =>
  team.slots.map((slot) => ({
    displayName: slot.displayName,
    reason,
    roundNumber,
    teamId: team.teamId,
    teamName: team.name,
    userId: slot.userId,
  }));

const individualMatchup = (
  input: RoundGeneratorInput,
  court: number,
  sideA: Participant[],
  sideB: Participant[],
  poolLabel: string | null = null
): GeneratedMatchup => {
  const slotsA = sideA.map(slotFor);
  const slotsB = sideB.map(slotFor);
  return {
    courtLabel: courtFor(input.league.courtLabels, court),
    matchupType: input.league.matchupType,
    poolLabel,
    roundNumber: input.roundNumber,
    sideA: slotsA,
    sideALabel: sideLabel(slotsA, input.league.matchupType),
    sideB: slotsB,
    sideBLabel: sideLabel(slotsB, input.league.matchupType),
  };
};

const teamMatchup = (
  input: RoundGeneratorInput,
  court: number,
  teamA: ResolvedTeam,
  teamB: ResolvedTeam,
  poolLabel: string | null = null
): GeneratedMatchup => ({
  courtLabel: courtFor(input.league.courtLabels, court),
  matchupType: input.league.matchupType,
  poolLabel,
  roundNumber: input.roundNumber,
  sideA: teamA.slots,
  sideALabel: sideLabel(teamA.slots, input.league.matchupType, teamA.name),
  sideB: teamB.slots,
  sideBLabel: sideLabel(teamB.slots, input.league.matchupType, teamB.name),
});

const crossPairs = (sideA: string[], sideB: string[]) =>
  sideA.flatMap((a) => sideB.map((b) => pairKey(a, b)));

const baseState = (
  input: RoundGeneratorInput,
  seedOrder: string[],
  seedSource: SeedSource
): SessionPlanState => ({
  matchupType: input.league.matchupType,
  preset: input.league.sessionFormat,
  seedOrder,
  seedSource,
  version: 1,
});

/**
 * The previous state rewound to just before this round, unless this round
 * starts a fresh plan. Rewinding makes regenerating a voided round safe.
 */
const continuingState = (input: RoundGeneratorInput) =>
  input.roundNumber > 1 &&
  input.previousState?.preset === input.league.sessionFormat
    ? rewindPlanState(input.previousState, input.roundNumber)
    : null;

const findDuplicate = (ids: string[]) => {
  const seen = new Set<string>();
  return ids.find((id) => {
    if (seen.has(id)) {
      return true;
    }
    seen.add(id);
    return false;
  });
};

const validateCommon = (
  input: RoundGeneratorInput,
  roundLimit: number
): DomainResult<null> => {
  if (!Number.isInteger(input.roundNumber) || input.roundNumber < 1) {
    return fail("VALIDATION_ERROR", "Round number must be 1 or higher.", {
      roundNumber: input.roundNumber,
    });
  }
  const duplicate =
    findDuplicate(input.participants.map((p) => p.userId)) ??
    findDuplicate((input.teams ?? []).map((team) => team.teamId)) ??
    findDuplicate(
      (input.teams ?? []).flatMap((team) => team.slots.map((s) => s.userId))
    );
  if (duplicate) {
    return fail("VALIDATION_ERROR", "A player or team is listed twice.", {
      id: duplicate,
    });
  }
  if (input.roundNumber > roundLimit) {
    return fail(
      "ROUNDS_EXHAUSTED",
      `This night only has ${roundLimit} rounds.`,
      { roundLimit, roundNumber: input.roundNumber }
    );
  }
  return ok(null);
};

// ---------------------------------------------------------------------------
// Social Rotate: new partners every round, sit-outs rotate fairly.
// ---------------------------------------------------------------------------

const pickSitOuts = (
  ordered: Participant[],
  count: number,
  state: SessionPlanState | null,
  seed: string
) => {
  if (count === 0) {
    return { playing: ordered, sitting: [] as Participant[] };
  }
  const played = state?.roundCounters ?? {};
  const byes = byeCounts(state);
  const rank = new Map(
    ordered.map((participant, index) => [participant.userId, index])
  );
  const sitting = ordered
    .toSorted(
      (a, b) =>
        (played[b.userId] ?? 0) - (played[a.userId] ?? 0) ||
        (byes.get(a.userId) ?? 0) - (byes.get(b.userId) ?? 0) ||
        (rank.get(b.userId) ?? 0) - (rank.get(a.userId) ?? 0) ||
        tieHash(seed, a.userId) - tieHash(seed, b.userId)
    )
    .slice(0, count);
  const sittingIds = new Set(sitting.map((participant) => participant.userId));
  return {
    playing: ordered.filter(
      (participant) => !sittingIds.has(participant.userId)
    ),
    sitting,
  };
};

/**
 * Greedy pairing. Each round the strongest unpaired player takes the first
 * candidate (in `candidateOrder`) they haven't been paired with yet; if
 * everyone is a repeat, the first candidate.
 */
const greedyPairs = (
  ordered: Participant[],
  history: Set<string>,
  candidateOrder: "weakest_first" | "closest_first"
): [Participant, Participant][] => {
  const pool = [...ordered];
  const pairs: [Participant, Participant][] = [];
  while (pool.length >= 2) {
    const first = pool.shift();
    if (!first) {
      break;
    }
    const candidates =
      candidateOrder === "weakest_first" ? pool.toReversed() : pool;
    const partner =
      candidates.find(
        (candidate) => !history.has(pairKey(first.userId, candidate.userId))
      ) ?? candidates[0];
    if (!partner) {
      break;
    }
    pool.splice(pool.indexOf(partner), 1);
    pairs.push([first, partner]);
  }
  return pairs;
};

export const generateSocialRotateRound: RoundGenerator = (input) => {
  const valid = validateCommon(input, input.league.roundsPerNight);
  if (!valid.ok) {
    return valid;
  }
  const singles = input.league.matchupType === "singles";
  const minimum = singles ? SINGLES_POD : DOUBLES_POD;
  if (input.participants.length < minimum) {
    return fail(
      "NOT_ENOUGH_PLAYERS",
      `Social Rotate needs at least ${minimum} players.`,
      { available: input.participants.length, minimum }
    );
  }
  const previous = continuingState(input);
  const seedSource =
    input.seedSource ??
    previous?.seedSource ??
    detectSeedSource(input.participants);
  const ordered = orderParticipants(input.participants, seedSource);
  const groupSize = singles ? SINGLES_POD : DOUBLES_POD;
  const { playing, sitting } = pickSitOuts(
    ordered,
    ordered.length % groupSize,
    previous,
    input.seed ?? input.league.id
  );
  const rank = new Map(
    ordered.map((participant, index) => [participant.userId, index])
  );
  const matchups: GeneratedMatchup[] = [];
  const partnerPairs: string[] = [];
  const opponentPairs: string[] = [];

  if (singles) {
    const pairs = greedyPairs(
      playing,
      new Set(previous?.opponentHistory),
      "closest_first"
    );
    for (const [index, [a, b]] of pairs.entries()) {
      matchups.push(individualMatchup(input, index, [a], [b]));
      opponentPairs.push(pairKey(a.userId, b.userId));
    }
  } else {
    const pairs = greedyPairs(
      playing,
      new Set(previous?.partnerHistory),
      "weakest_first"
    );
    const average = (pair: [Participant, Participant]) =>
      ((rank.get(pair[0].userId) ?? 0) + (rank.get(pair[1].userId) ?? 0)) / 2;
    const sorted = pairs.toSorted(
      (a, b) =>
        average(a) - average(b) || a[0].userId.localeCompare(b[0].userId)
    );
    const courts = sorted.length / 2;
    for (let court = 0; court < courts; court += 1) {
      const sideA = sorted[court];
      const sideB = sorted[sorted.length - 1 - court];
      if (!(sideA && sideB)) {
        continue;
      }
      matchups.push(individualMatchup(input, court, sideA, sideB));
      partnerPairs.push(
        pairKey(sideA[0].userId, sideA[1].userId),
        pairKey(sideB[0].userId, sideB[1].userId)
      );
      opponentPairs.push(
        ...crossPairs(
          sideA.map((p) => p.userId),
          sideB.map((p) => p.userId)
        )
      );
    }
  }

  const byes = sitting.map((participant) =>
    byeFor(participant, input.roundNumber, "sit_out")
  );
  const seedOrder = [
    ...new Set([
      ...(previous?.seedOrder ?? []),
      ...ordered.map((participant) => participant.userId),
    ]),
  ];
  const planState = mergePlanState(
    previous
      ? { ...previous, seedOrder }
      : baseState(input, seedOrder, seedSource),
    {
      byes,
      opponentPairs,
      partnerPairs,
      playedIds: playing.map((participant) => participant.userId),
      roundNumber: input.roundNumber,
    }
  );
  return ok({ byes, matchups, planState });
};

// ---------------------------------------------------------------------------
// Up & Down Ladder: pods of 4 by Step, partners rotate, pods lock at round 1.
// ---------------------------------------------------------------------------

/** Step for every participant, placing newcomers the same way standings do. */
const ladderSteps = (participants: Participant[], floor: number) => {
  const steps = new Map<string, number>();
  const placed = participants.filter((p) => (p.ladderStep ?? null) !== null);
  for (const participant of placed) {
    steps.set(participant.userId, participant.ladderStep ?? floor);
  }
  const newcomers = participants.filter((p) => (p.ladderStep ?? null) === null);
  if (placed.length === 0) {
    const ordered = orderParticipants(newcomers, "rating");
    for (const [seedIndex, participant] of ordered.entries()) {
      steps.set(
        participant.userId,
        initialLadderStep({ floor, seedIndex, total: ordered.length })
      );
    }
    return steps;
  }
  const newcomerStep = placeNewcomerStep({
    existingSteps: placed.map((p) => p.ladderStep ?? floor),
    floor,
  });
  for (const participant of newcomers) {
    steps.set(participant.userId, newcomerStep);
  }
  return steps;
};

const lockLadderPods = (input: RoundGeneratorInput, podSize: number) => {
  const floor = input.ladderStepFloor ?? DEFAULT_LADDER_STEP_FLOOR;
  const steps = ladderSteps(input.participants, floor);
  const ordered = input.participants.toSorted(
    (a, b) =>
      (steps.get(a.userId) ?? floor) - (steps.get(b.userId) ?? floor) ||
      (b.rating ?? -MISSING_SEED) - (a.rating ?? -MISSING_SEED) ||
      a.displayName.localeCompare(b.displayName) ||
      a.userId.localeCompare(b.userId)
  );
  const podCount = Math.floor(ordered.length / podSize);
  const lockedPods = Array.from({ length: podCount }, (_, podIndex) => ({
    memberIds: ordered
      .slice(podIndex * podSize, podIndex * podSize + podSize)
      .map((participant) => participant.userId),
    podIndex,
  }));
  return { lockedPods, ordered };
};

export const generateUpDownLadderRound: RoundGenerator = (input) => {
  const valid = validateCommon(input, input.league.roundsPerNight);
  if (!valid.ok) {
    return valid;
  }
  const singles = input.league.matchupType === "singles";
  const podSize = singles ? SINGLES_POD : DOUBLES_POD;
  let previous = continuingState(input);
  if (!previous?.lockedPods) {
    previous = null;
  }
  if (!previous && input.participants.length < podSize) {
    return fail(
      "NOT_ENOUGH_PLAYERS",
      `The ladder needs at least ${podSize} players to make a pod.`,
      { available: input.participants.length, minimum: podSize }
    );
  }
  let state: SessionPlanState;
  if (previous) {
    state = previous;
  } else {
    const { lockedPods, ordered } = lockLadderPods(input, podSize);
    state = {
      ...baseState(
        input,
        ordered.map((participant) => participant.userId),
        "standing"
      ),
      lockedPods,
    };
  }

  const byId = new Map(input.participants.map((p) => [p.userId, p]));
  const inPod = new Set<string>();
  const matchups: GeneratedMatchup[] = [];
  const byes: GeneratedBye[] = [];
  const partnerPairs: string[] = [];
  const opponentPairs: string[] = [];
  const playedIds: string[] = [];
  const pairing =
    LADDER_DOUBLES_PAIRINGS[
      (input.roundNumber - 1) % LADDER_DOUBLES_PAIRINGS.length
    ];

  for (const pod of state.lockedPods ?? []) {
    for (const id of pod.memberIds) {
      inPod.add(id);
    }
    const members = pod.memberIds.map((id) => byId.get(id));
    const present = members.filter((member) => member !== undefined);
    if (present.length < pod.memberIds.length || present.length !== podSize) {
      byes.push(
        ...present.map((member) =>
          byeFor(member, input.roundNumber, "pod_incomplete")
        )
      );
      continue;
    }
    let sideA: Participant[];
    let sideB: Participant[];
    if (singles || !pairing) {
      sideA = present.slice(0, 1);
      sideB = present.slice(1, 2);
    } else {
      sideA = pairing[0]
        .map((index) => present[index])
        .filter((p) => p !== undefined);
      sideB = pairing[1]
        .map((index) => present[index])
        .filter((p) => p !== undefined);
    }
    matchups.push(
      individualMatchup(
        input,
        pod.podIndex,
        sideA,
        sideB,
        `Pod ${pod.podIndex + 1}`
      )
    );
    if (!singles) {
      partnerPairs.push(
        ...[sideA, sideB].map((side) =>
          pairKey(side[0]?.userId ?? "", side[1]?.userId ?? "")
        )
      );
    }
    opponentPairs.push(
      ...crossPairs(
        sideA.map((p) => p.userId),
        sideB.map((p) => p.userId)
      )
    );
    playedIds.push(...present.map((p) => p.userId));
  }

  const lockedAtStart = new Set(state.seedOrder);
  for (const participant of orderParticipants(input.participants, "standing")) {
    if (!inPod.has(participant.userId)) {
      byes.push(
        byeFor(
          participant,
          input.roundNumber,
          lockedAtStart.has(participant.userId) ? "sit_out" : "not_in_pod"
        )
      );
    }
  }

  const planState = mergePlanState(state, {
    byes,
    opponentPairs,
    partnerPairs,
    playedIds,
    roundNumber: input.roundNumber,
  });
  return ok({ byes, matchups, planState });
};

// ---------------------------------------------------------------------------
// Team presets (Fixed Teams, Pool Play).
// ---------------------------------------------------------------------------

const compareTeams = (a: ResolvedTeam, b: ResolvedTeam) =>
  (a.seedRank ?? MISSING_SEED) - (b.seedRank ?? MISSING_SEED) ||
  (b.rating ?? -MISSING_SEED) - (a.rating ?? -MISSING_SEED) ||
  a.name.localeCompare(b.name) ||
  a.teamId.localeCompare(b.teamId);

/**
 * Circle-method round robin pairs for one round. `ids` gets the bye
 * sentinel when odd. Each id meets every other once over `length - 1`
 * consecutive rotations.
 */
export const circlePairs = (
  ids: string[],
  rotation: number
): [string, string][] => {
  const list = ids.length % 2 === 1 ? [...ids, BYE_SENTINEL] : [...ids];
  if (list.length < 2) {
    return [];
  }
  const [fixed, ...rest] = list;
  const turns = rest.length;
  const shift = ((rotation % turns) + turns) % turns;
  const rotated = [
    fixed ?? BYE_SENTINEL,
    ...rest.slice(turns - shift),
    ...rest.slice(0, turns - shift),
  ];
  const pairs: [string, string][] = [];
  for (let index = 0; index < rotated.length / 2; index += 1) {
    const a = rotated[index];
    const b = rotated[rotated.length - 1 - index];
    if (a !== undefined && b !== undefined) {
      pairs.push([a, b]);
    }
  }
  return pairs;
};

/** Rounds a full circle needs for `count` entrants. */
const circleRounds = (count: number) => {
  if (count < 2) {
    return 0;
  }
  return count % 2 === 0 ? count - 1 : count;
};

const pairTeams = (
  input: RoundGeneratorInput,
  pairs: [string, string][],
  byId: Map<string, ResolvedTeam>,
  courtStart: number,
  poolLabel: string | null
) => {
  const matchups: GeneratedMatchup[] = [];
  const byes: GeneratedBye[] = [];
  const opponentPairs: string[] = [];
  const playedIds: string[] = [];
  let court = courtStart;
  for (const [aId, bId] of pairs) {
    const teamA = byId.get(aId);
    const teamB = byId.get(bId);
    if (teamA && teamB) {
      matchups.push(teamMatchup(input, court, teamA, teamB, poolLabel));
      court += 1;
      opponentPairs.push(pairKey(aId, bId));
      playedIds.push(aId, bId);
      continue;
    }
    const lone = teamA ?? teamB;
    if (lone) {
      const reason =
        aId === BYE_SENTINEL || bId === BYE_SENTINEL
          ? "odd_count"
          : "opponent_unavailable";
      byes.push(...teamByes(lone, input.roundNumber, reason));
    }
  }
  return { byes, court, matchups, opponentPairs, playedIds };
};

const requireTeams = (
  input: RoundGeneratorInput,
  label: string
): DomainResult<ResolvedTeam[]> => {
  const teams = (input.teams ?? []).filter((team) => team.slots.length > 0);
  if (teams.length < 2) {
    return fail("NOT_ENOUGH_PLAYERS", `${label} needs at least 2 teams.`, {
      available: teams.length,
      minimum: 2,
    });
  }
  return ok(teams);
};

export const generateFixedShuffleRound: RoundGenerator = (input) => {
  const valid = validateCommon(input, input.league.roundsPerNight);
  if (!valid.ok) {
    return valid;
  }
  const teamsResult = requireTeams(input, "Fixed Teams");
  if (!teamsResult.ok) {
    return teamsResult;
  }
  const previous = continuingState(input);
  const present = teamsResult.value.toSorted(compareTeams);
  const presentIds = new Set(present.map((team) => team.teamId));
  // Keep the order locked at round 1 so the rotation stays a round robin.
  const order = [
    ...(previous?.seedOrder ?? []).filter((id) => presentIds.has(id)),
    ...present
      .map((team) => team.teamId)
      .filter((id) => !(previous?.seedOrder ?? []).includes(id)),
  ];
  const entrants = order.length % 2 === 1 ? order.length + 1 : order.length;
  const sessionOffset =
    (Math.max(1, input.sessionNumber ?? 1) - 1) * input.league.roundsPerNight;
  const rotation = (sessionOffset + input.roundNumber - 1) % (entrants - 1);
  const byId = new Map(present.map((team) => [team.teamId, team]));
  const round = pairTeams(input, circlePairs(order, rotation), byId, 0, null);
  const state = previous
    ? {
        ...previous,
        seedOrder: [...new Set([...previous.seedOrder, ...order])],
      }
    : baseState(input, order, "standing");
  const planState = mergePlanState(state, {
    byes: round.byes,
    opponentPairs: round.opponentPairs,
    playedIds: round.playedIds,
    roundNumber: input.roundNumber,
  });
  return ok({ byes: round.byes, matchups: round.matchups, planState });
};

/** Number of pools for `teamCount` teams at the configured pool size. */
export const poolCount = (teamCount: number, poolSize: number) =>
  Math.max(
    1,
    Math.min(
      Math.ceil(teamCount / Math.max(1, poolSize)),
      Math.floor(teamCount / 2) || 1
    )
  );

export const poolLabel = (index: number) => {
  let label = "";
  let value = index;
  do {
    label = `${POOL_LETTERS[value % POOL_LETTERS.length] ?? "A"}${label}`;
    value = Math.floor(value / POOL_LETTERS.length) - 1;
  } while (value >= 0);
  return `Pool ${label}`;
};

/** Snake seeding: seeds 1..K go across, K+1..2K come back. */
export const snakePools = (teamIds: string[], pools: number) => {
  const buckets: string[][] = Array.from({ length: pools }, () => []);
  for (const [index, id] of teamIds.entries()) {
    const row = Math.floor(index / pools);
    const column = index % pools;
    const bucket = row % 2 === 0 ? column : pools - 1 - column;
    buckets[bucket]?.push(id);
  }
  return buckets.map((ids, index) => ({
    poolLabel: poolLabel(index),
    teamIds: ids,
  }));
};

const poolPlayLimit = (input: RoundGeneratorInput) => {
  const pools =
    input.previousState?.preset === "pool_play" && input.roundNumber > 1
      ? input.previousState.pools
      : undefined;
  const largest = pools
    ? Math.max(0, ...pools.map((pool) => pool.teamIds.length))
    : Math.ceil(
        (input.teams?.length ?? 0) /
          poolCount(input.teams?.length ?? 0, input.league.poolSize)
      );
  // Pool play runs each pool's full round robin.
  return Math.max(1, circleRounds(largest));
};

export const generatePoolPlayRound: RoundGenerator = (input) => {
  const valid = validateCommon(input, poolPlayLimit(input));
  if (!valid.ok) {
    return valid;
  }
  const teamsResult = requireTeams(input, "Pool Play");
  if (!teamsResult.ok) {
    return teamsResult;
  }
  const previous = continuingState(input);
  const present = teamsResult.value.toSorted(compareTeams);
  let state: SessionPlanState;
  if (previous?.pools) {
    state = previous;
  } else {
    const ids = present.map((team) => team.teamId);
    state = {
      ...baseState(input, ids, "standing"),
      pools: snakePools(ids, poolCount(ids.length, input.league.poolSize)),
    };
  }
  const byId = new Map(present.map((team) => [team.teamId, team]));
  const matchups: GeneratedMatchup[] = [];
  const byes: GeneratedBye[] = [];
  const opponentPairs: string[] = [];
  const playedIds: string[] = [];
  let court = 0;
  const pooled = new Set<string>();
  for (const pool of state.pools ?? []) {
    for (const id of pool.teamIds) {
      pooled.add(id);
    }
    if (input.roundNumber > circleRounds(pool.teamIds.length)) {
      for (const id of pool.teamIds) {
        const team = byId.get(id);
        if (team) {
          byes.push(...teamByes(team, input.roundNumber, "pool_complete"));
        }
      }
      continue;
    }
    const round = pairTeams(
      input,
      circlePairs(pool.teamIds, input.roundNumber - 1),
      byId,
      court,
      pool.poolLabel
    );
    ({ court } = round);
    matchups.push(...round.matchups);
    byes.push(...round.byes);
    opponentPairs.push(...round.opponentPairs);
    playedIds.push(...round.playedIds);
  }
  for (const team of present) {
    if (!pooled.has(team.teamId)) {
      byes.push(...teamByes(team, input.roundNumber, "not_in_pod"));
    }
  }
  const planState = mergePlanState(state, {
    byes,
    opponentPairs,
    playedIds,
    roundNumber: input.roundNumber,
  });
  return ok({ byes, matchups, planState });
};

export const ROUND_GENERATORS: Record<SessionFormat, RoundGenerator> = {
  fixed_shuffle: generateFixedShuffleRound,
  pool_play: generatePoolPlayRound,
  social_rotate: generateSocialRotateRound,
  up_down_ladder: generateUpDownLadderRound,
};

/** Generates one round with the league's session preset. */
export const generateRound = (
  input: RoundGeneratorInput
): DomainResult<GeneratedSessionRound> =>
  ROUND_GENERATORS[input.league.sessionFormat](input);
