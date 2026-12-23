/**
 * Pure bracket helpers shared by bracket generation (events routes, demo
 * seeding) and live advancement (EventCoordinator). The event_match table has
 * no explicit bracket position, so a match's slot is its index within its
 * round when sorted by createdAt, scheduledAt, then id. Generation staggers
 * createdAt by one millisecond per match so that order is stable.
 */

export type BracketMatchStatus =
  | "cancelled"
  | "completed"
  | "in_progress"
  | "scheduled";

export interface BracketMatchInput {
  courtLabel?: string | null;
  createdAt?: Date | null;
  id: string;
  playerOneUserId?: string | null;
  playerTwoUserId?: string | null;
  round: number;
  scheduledAt?: Date | null;
  status: BracketMatchStatus;
  winnerUserId?: string | null;
}

export interface GeneratedMatch {
  courtLabel: string | null;
  createdAt: Date;
  eventId: string;
  id: string;
  playerOneUserId: string | null;
  playerTwoUserId: string | null;
  round: number;
  scheduledAt: Date | null;
  status: BracketMatchStatus;
  winnerUserId: string | null;
}

interface GenerateOptions {
  courtLabels: string[];
  createId: () => string;
  eventId: string;
  /** Player ids in seed order: index 0 is seed #1. */
  playerIds: string[];
  /** Optional first scheduled start; later slots are offset from it. */
  startAt?: Date;
  now?: Date;
}

const MATCH_SLOT_MS = 600_000;
const ROUND_GAP_MS = 1_800_000;

const courtFor = (courtLabels: string[], index: number) =>
  courtLabels.length > 0
    ? (courtLabels[index % courtLabels.length] ?? null)
    : null;

/**
 * Standard tournament seed placement: 1 and 2 can only meet in the final,
 * 1-4 only in the semifinals, and so on. For 8 slots this is
 * [1, 8, 4, 5, 2, 7, 3, 6].
 */
export const standardSeedOrder = (bracketSize: number): number[] => {
  let order = [1];
  while (order.length < bracketSize) {
    const size = order.length * 2;
    order = order.flatMap((seed) => [seed, size + 1 - seed]);
  }
  return order;
};

export const nextPowerOfTwo = (count: number) =>
  count <= 1 ? 1 : 2 ** Math.ceil(Math.log2(count));

const compareDates = (left?: Date | null, right?: Date | null) =>
  (left?.getTime() ?? 0) - (right?.getTime() ?? 0);

/** Stable within-round order used to derive bracket slot positions. */
export const sortRoundMatches = <T extends BracketMatchInput>(
  matches: T[]
): T[] =>
  [...matches].toSorted(
    (left, right) =>
      left.round - right.round ||
      compareDates(left.createdAt, right.createdAt) ||
      compareDates(left.scheduledAt, right.scheduledAt) ||
      left.id.localeCompare(right.id)
  );

const groupByRound = <T extends BracketMatchInput>(matches: T[]) => {
  const rounds = new Map<number, T[]>();
  for (const match of sortRoundMatches(matches)) {
    const list = rounds.get(match.round) ?? [];
    list.push(match);
    rounds.set(match.round, list);
  }
  return rounds;
};

export interface AdvancementPlan {
  /** Next-round matches that do not exist yet (legacy round-1-only brackets). */
  creates: {
    playerOneUserId: string | null;
    playerTwoUserId: string | null;
    round: number;
    slot: number;
  }[];
  /** Matches whose players are both known for the first time. */
  readyMatchIds: string[];
  /** Winner of the final, once it is completed. */
  championUserId: string | null;
  updates: {
    id: string;
    playerOneUserId: string | null;
    playerTwoUserId: string | null;
    status?: BracketMatchStatus;
    winnerUserId?: string | null;
  }[];
}

const winnerOf = (feeder?: BracketMatchInput) =>
  feeder?.status === "completed" ? (feeder.winnerUserId ?? null) : null;

/**
 * Resolves one next-round slot from its two feeder matches. Returns the slot's
 * new state plus any create, update, or ready signal for the plan.
 */
const planNextSlot = ({
  feederOne,
  feederTwo,
  nextRound,
  slot,
  target,
}: {
  feederOne?: BracketMatchInput;
  feederTwo?: BracketMatchInput;
  nextRound: number;
  slot: number;
  target?: BracketMatchInput;
}): {
  create?: AdvancementPlan["creates"][number];
  ready?: boolean;
  state: BracketMatchInput;
  update?: AdvancementPlan["updates"][number];
} => {
  if (!target) {
    const playerOneUserId = winnerOf(feederOne);
    const playerTwoUserId = winnerOf(feederTwo);
    return {
      create: { playerOneUserId, playerTwoUserId, round: nextRound, slot },
      state: {
        id: `pending-${nextRound}-${slot}`,
        playerOneUserId,
        playerTwoUserId,
        round: nextRound,
        status: "scheduled",
      },
    };
  }
  if (target.status !== "scheduled") {
    return { state: target };
  }
  const previousOne = target.playerOneUserId ?? null;
  const previousTwo = target.playerTwoUserId ?? null;
  const playerOneUserId = winnerOf(feederOne) ?? previousOne;
  const playerTwoUserId = winnerOf(feederTwo) ?? previousTwo;
  const state = { ...target, playerOneUserId, playerTwoUserId };
  if (playerOneUserId === previousOne && playerTwoUserId === previousTwo) {
    return { state };
  }
  return {
    ready: Boolean(
      playerOneUserId && playerTwoUserId && !(previousOne && previousTwo)
    ),
    state,
    update: { id: target.id, playerOneUserId, playerTwoUserId },
  };
};

/**
 * Places every completed match's winner into its next-round slot right away
 * (match i of round r feeds match floor(i / 2) of round r + 1, side i % 2).
 * Matches already in progress or completed are never rewritten, so a late
 * correction cannot rewrite history that has been played on.
 */
export const planSingleEliminationAdvancement = (
  matches: BracketMatchInput[]
): AdvancementPlan => {
  const plan: AdvancementPlan = {
    championUserId: null,
    creates: [],
    readyMatchIds: [],
    updates: [],
  };
  // Cancelled matches keep their slot (winnerOf treats them as no winner);
  // filtering them out would renumber the round and misplace later winners.
  const rounds = groupByRound(matches);
  const [firstRound] = [...rounds.keys()].toSorted((a, b) => a - b);
  if (firstRound === undefined) {
    return plan;
  }

  let round = firstRound;
  let current: BracketMatchInput[] = rounds.get(round) ?? [];
  while (current.length > 1) {
    const nextRound = round + 1;
    const existingNext = rounds.get(nextRound) ?? [];
    const nextState: BracketMatchInput[] = [];
    const roundCreates: AdvancementPlan["creates"] = [];

    for (let slot = 0; slot < Math.ceil(current.length / 2); slot += 1) {
      const result = planNextSlot({
        feederOne: current[slot * 2],
        feederTwo: current[slot * 2 + 1],
        nextRound,
        slot,
        target: existingNext[slot],
      });
      nextState.push(result.state);
      if (result.create) {
        roundCreates.push(result.create);
      }
      if (result.update) {
        plan.updates.push(result.update);
      }
      if (result.ready) {
        plan.readyMatchIds.push(result.state.id);
      }
    }

    // Missing rounds (brackets generated before placeholders existed) are
    // created as a whole so their slot order stays stable.
    if (
      roundCreates.some(
        (create) => create.playerOneUserId || create.playerTwoUserId
      )
    ) {
      plan.creates.push(...roundCreates);
    }

    round = nextRound;
    current = nextState;
  }

  const [finalMatch] = current;
  if (finalMatch?.status === "completed" && finalMatch.winnerUserId) {
    plan.championUserId = finalMatch.winnerUserId;
  }

  return plan;
};

/**
 * Seeded single-elimination bracket: pads to a power of two, places seeds in
 * standard order, auto-completes byes for the top seeds, and pre-creates every
 * later round as a placeholder so winners can advance one match at a time.
 */
export const buildSingleEliminationMatches = ({
  courtLabels,
  createId,
  eventId,
  now = new Date(),
  playerIds,
  startAt,
}: GenerateOptions): GeneratedMatch[] => {
  if (playerIds.length < 2) {
    return [];
  }
  const bracketSize = nextPowerOfTwo(playerIds.length);
  const order = standardSeedOrder(bracketSize);
  const matches: GeneratedMatch[] = [];
  let sequence = 0;
  const base = now.getTime();

  const pushMatch = (
    round: number,
    slot: number,
    playerOneUserId: string | null,
    playerTwoUserId: string | null
  ) => {
    const isBye =
      round === 1 && Boolean(playerOneUserId) !== Boolean(playerTwoUserId);
    matches.push({
      courtLabel: courtFor(courtLabels, slot),
      createdAt: new Date(base + sequence),
      eventId,
      id: createId(),
      playerOneUserId: playerOneUserId ?? playerTwoUserId,
      playerTwoUserId: playerOneUserId ? playerTwoUserId : null,
      round,
      scheduledAt: startAt
        ? new Date(
            startAt.getTime() +
              slot * MATCH_SLOT_MS +
              (round - 1) * ROUND_GAP_MS
          )
        : null,
      status: isBye ? "completed" : "scheduled",
      winnerUserId: isBye ? (playerOneUserId ?? playerTwoUserId) : null,
    });
    sequence += 1;
  };

  const firstRoundCount = bracketSize / 2;
  for (let slot = 0; slot < firstRoundCount; slot += 1) {
    const seedOne = order[slot * 2] ?? 0;
    const seedTwo = order[slot * 2 + 1] ?? 0;
    pushMatch(
      1,
      slot,
      playerIds[seedOne - 1] ?? null,
      playerIds[seedTwo - 1] ?? null
    );
  }
  let round = 2;
  for (let count = firstRoundCount / 2; count >= 1; count /= 2) {
    for (let slot = 0; slot < count; slot += 1) {
      pushMatch(round, slot, null, null);
    }
    round += 1;
  }

  // Byes advance straight into round 2.
  const plan = planSingleEliminationAdvancement(matches);
  for (const update of plan.updates) {
    const target = matches.find((match) => match.id === update.id);
    if (target) {
      target.playerOneUserId = update.playerOneUserId;
      target.playerTwoUserId = update.playerTwoUserId;
    }
  }

  return matches;
};

/**
 * Round robin via the circle method: everyone plays everyone exactly once and
 * nobody plays twice in the same round. An odd field gets a rotating bye.
 */
export const buildRoundRobinMatches = ({
  courtLabels,
  createId,
  eventId,
  now = new Date(),
  playerIds,
  startAt,
}: GenerateOptions): GeneratedMatch[] => {
  if (playerIds.length < 2) {
    return [];
  }
  const slots: (string | null)[] = [...playerIds];
  if (slots.length % 2 === 1) {
    slots.push(null);
  }
  const roundCount = slots.length - 1;
  const half = slots.length / 2;
  const matches: GeneratedMatch[] = [];
  const base = now.getTime();
  let rotation = slots;

  for (let roundIndex = 0; roundIndex < roundCount; roundIndex += 1) {
    let court = 0;
    for (let pair = 0; pair < half; pair += 1) {
      const home = rotation[pair] ?? null;
      const away = rotation[rotation.length - 1 - pair] ?? null;
      if (!(home && away)) {
        continue;
      }
      matches.push({
        courtLabel: courtFor(courtLabels, court),
        createdAt: new Date(base + matches.length),
        eventId,
        id: createId(),
        playerOneUserId: home,
        playerTwoUserId: away,
        round: roundIndex + 1,
        scheduledAt: startAt
          ? new Date(
              startAt.getTime() +
                Math.floor(court / Math.max(courtLabels.length, 1)) *
                  MATCH_SLOT_MS +
                roundIndex * ROUND_GAP_MS
            )
          : null,
        status: "scheduled",
        winnerUserId: null,
      });
      court += 1;
    }
    // Keep the first player fixed and rotate everyone else one step.
    const [fixed, ...rest] = rotation;
    const last = rest.pop() ?? null;
    rotation = [fixed ?? null, last, ...rest];
  }

  return matches;
};

/** Number of single-elimination rounds for a field of this size. */
export const singleEliminationRoundCount = (playerCount: number) =>
  Math.max(1, Math.log2(nextPowerOfTwo(playerCount)));
