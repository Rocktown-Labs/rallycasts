import type {
  CheckInStatus,
  LeagueContainer,
  MatchupStatus,
  MatchupType,
  SessionFormat,
  SessionStatus,
  StandingSortKey,
} from "./types";

/**
 * Ladder Steps are tiers (Cameron, Call #2 Option A): Step 1 is the top,
 * `floor` is the bottom, and several players can share a Step.
 */

export type SubjectType = "user" | "team";

export interface StandingsSubject {
  subjectType: SubjectType;
  subjectId: string;
  divisionId: string | null;
  displayName: string;
  rating?: number | null;
  ladderStep?: number | null;
  previousStep?: number | null;
  stepDelta?: number | null;
  /** Registration order, used to spread a brand-new ladder. */
  seedIndex?: number | null;
}

export interface StandingsMatchup {
  id: string;
  sessionId: string;
  divisionId: string | null;
  roundNumber: number;
  status: MatchupStatus;
  sideATeamId: string | null;
  sideBTeamId: string | null;
  sideALabel: string | null;
  sideBLabel: string | null;
  sideAPlayers: string[];
  sideBPlayers: string[];
  winnerSide: "a" | "b" | null;
  sideAPoints: number | null;
  sideBPoints: number | null;
  gamesWonA?: number | null;
  gamesWonB?: number | null;
  completedAt: Date | null;
  sessionNumber: number;
}

export interface StandingsSource {
  league: {
    id: string;
    containerType: LeagueContainer;
    sessionFormat: SessionFormat;
    matchupType: MatchupType;
    participationMinPct: number;
    participationGraceSessions: number;
    ladderStepFloor: number;
    ladderRollingCap: number;
    standingsSort: StandingSortKey[];
    seasonStartAt?: Date | null;
    seasonEndAt?: Date | null;
  };
  divisions: {
    id: string;
    name: string;
    ladderStepFloor?: number | null;
    sortOrder: number;
  }[];
  sessions: {
    id: string;
    sessionNumber: number;
    scheduledAt: Date;
    status: SessionStatus;
    divisionId: string | null;
  }[];
  subjects: StandingsSubject[];
  matchups: StandingsMatchup[];
  checkIns?: { sessionId: string; userId: string; status: CheckInStatus }[];
}

export interface ComputedStanding {
  subjectType: SubjectType;
  subjectId: string;
  displayName: string;
  divisionId: string | null;
  rank: number;
  sessionsPlayed: number;
  sessionsEligible: number;
  participationPct: number;
  matchesWon: number;
  matchesLost: number;
  matchesTied: number;
  pointsFor: number;
  pointsAgainst: number;
  pointDiff: number;
  winPct: number;
  avgPointDiff: number;
  gamesWon: number;
  gamesLost: number;
  ladderStep: number | null;
  previousStep: number | null;
  stepDelta: number | null;
  lastPlayedAt: Date | null;
  eligible: boolean;
}

export interface StandingsOptions {
  /** Live preview: also count the active session (never persisted). */
  includeActiveSession?: boolean;
  /** Live preview: also count these sessions. */
  includeSessionIds?: string[];
}

const PCT_EPSILON = 1e-9;
const FULL_PCT = 100;
const MIN_POOL_QUALIFIERS = 2;
const MAX_PLAYOFF_QUALIFIERS = 64;

export const clampStep = (step: number, floor: number) =>
  Math.min(Math.max(1, Math.round(step)), Math.max(1, floor));

/**
 * Participation gate. The first `graceSessions` held sessions don't count
 * against anyone, so everyone is eligible until the denominator is positive.
 */
export const participationFor = (args: {
  sessionsPlayed: number;
  sessionsHeld: number;
  minPct: number;
  graceSessions: number;
}): {
  sessionsEligible: number;
  participationPct: number;
  eligible: boolean;
} => {
  const sessionsEligible = Math.max(0, args.sessionsHeld - args.graceSessions);
  const participationPct =
    sessionsEligible === 0
      ? FULL_PCT
      : Math.min(FULL_PCT, (args.sessionsPlayed / sessionsEligible) * FULL_PCT);
  return {
    eligible: participationPct + PCT_EPSILON >= args.minPct,
    participationPct,
    sessionsEligible,
  };
};

/**
 * Brand-new ladder: spread entrants across Steps 1..floor by seed order, so
 * the top seed starts on Step 1 and the bottom seed on the floor.
 */
export const initialLadderStep = (args: {
  seedIndex: number;
  total: number;
  floor: number;
}): number =>
  Math.min(
    args.floor,
    1 + Math.floor((args.seedIndex * args.floor) / Math.max(1, args.total))
  );

/**
 * Newcomer on an established ladder: the median existing Step (rounded),
 * clamped to 1..floor. With fewer than 2 existing players, the floor.
 */
export const placeNewcomerStep = (args: {
  existingSteps: number[];
  floor: number;
}): number => {
  if (args.existingSteps.length < 2) {
    return Math.max(1, args.floor);
  }
  const sorted = args.existingSteps.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? (sorted[middle] ?? args.floor)
      : ((sorted[middle - 1] ?? args.floor) + (sorted[middle] ?? args.floor)) /
        2;
  return clampStep(median, args.floor);
};

const NULL_STEP = Number.POSITIVE_INFINITY;

const dateValue = (value: Date | null) =>
  value ? value.getTime() : Number.NEGATIVE_INFINITY;

const compareByKey = (
  key: StandingSortKey,
  a: ComputedStanding,
  b: ComputedStanding,
  nameOf: (row: ComputedStanding) => string
): number => {
  switch (key) {
    case "win_pct": {
      return b.winPct - a.winPct;
    }
    case "avg_point_diff": {
      return b.avgPointDiff - a.avgPointDiff;
    }
    case "sessions_played": {
      return b.sessionsPlayed - a.sessionsPlayed;
    }
    case "points_for": {
      return b.pointsFor - a.pointsFor;
    }
    case "ladder_step": {
      const diff = (a.ladderStep ?? NULL_STEP) - (b.ladderStep ?? NULL_STEP);
      return Number.isNaN(diff) ? 0 : diff;
    }
    case "last_played_at": {
      const diff = dateValue(b.lastPlayedAt) - dateValue(a.lastPlayedAt);
      return Number.isNaN(diff) ? 0 : diff;
    }
    case "name": {
      return nameOf(a).localeCompare(nameOf(b));
    }
    default: {
      return 0;
    }
  }
};

/**
 * Comparator for one division. Ineligible rows always sort after eligible
 * ones; then the configured keys; then name and id for a total order.
 */
export const compareStandings =
  (sort: StandingSortKey[], _containerType: LeagueContainer) =>
  (
    a: ComputedStanding,
    b: ComputedStanding,
    names?: Map<string, string>
  ): number => {
    if (a.eligible !== b.eligible) {
      return a.eligible ? -1 : 1;
    }
    const nameOf = (row: ComputedStanding) =>
      names?.get(row.subjectId) ?? row.displayName;
    for (const key of sort) {
      const result = compareByKey(key, a, b, nameOf);
      if (result !== 0) {
        return result;
      }
    }
    return (
      nameOf(a).localeCompare(nameOf(b)) ||
      a.subjectId.localeCompare(b.subjectId)
    );
  };

interface Tally {
  matchesWon: number;
  matchesLost: number;
  matchesTied: number;
  pointsFor: number;
  pointsAgainst: number;
  gamesWon: number;
  gamesLost: number;
  lastPlayedAt: Date | null;
}

const emptyTally = (): Tally => ({
  gamesLost: 0,
  gamesWon: 0,
  lastPlayedAt: null,
  matchesLost: 0,
  matchesTied: 0,
  matchesWon: 0,
  pointsAgainst: 0,
  pointsFor: 0,
});

const CREDITED_STATUSES = new Set<MatchupStatus>(["completed", "forfeit"]);

const creditSide = (
  tally: Tally,
  matchup: StandingsMatchup,
  side: "a" | "b",
  playedAt: Date | null
) => {
  const own = side === "a" ? matchup.sideAPoints : matchup.sideBPoints;
  const other = side === "a" ? matchup.sideBPoints : matchup.sideAPoints;
  const ownGames = side === "a" ? matchup.gamesWonA : matchup.gamesWonB;
  const otherGames = side === "a" ? matchup.gamesWonB : matchup.gamesWonA;
  if (matchup.winnerSide === null) {
    tally.matchesTied += 1;
  } else if (matchup.winnerSide === side) {
    tally.matchesWon += 1;
  } else {
    tally.matchesLost += 1;
  }
  tally.pointsFor += own ?? 0;
  tally.pointsAgainst += other ?? 0;
  tally.gamesWon += ownGames ?? 0;
  tally.gamesLost += otherGames ?? 0;
  if (playedAt && dateValue(playedAt) > dateValue(tally.lastPlayedAt)) {
    tally.lastPlayedAt = playedAt;
  }
};

const sidesFor = (
  matchup: StandingsMatchup,
  subjectType: SubjectType
): { a: string[]; b: string[] } =>
  subjectType === "team"
    ? {
        a: matchup.sideATeamId ? [matchup.sideATeamId] : [],
        b: matchup.sideBTeamId ? [matchup.sideBTeamId] : [],
      }
    : { a: matchup.sideAPlayers, b: matchup.sideBPlayers };

const inDivision = (
  sessionDivision: string | null,
  subjectDivision: string | null
) => sessionDivision === null || sessionDivision === subjectDivision;

/** A division's Step floor falls back to the league default when unset. */
export const resolveStepFloor = (
  leagueFloor: number,
  divisionFloor?: number | null
): number => divisionFloor ?? leagueFloor;

export const stepFloorFor = (
  source: StandingsSource,
  divisionId: string | null
): number =>
  resolveStepFloor(
    source.league.ladderStepFloor,
    source.divisions.find((division) => division.id === divisionId)
      ?.ladderStepFloor
  );

/**
 * Ladder Steps for every subject: stored steps are kept; a brand-new
 * division is spread across 1..floor by rating then registration order;
 * newcomers to an established division start at the median Step.
 */
const resolveLadderSteps = (source: StandingsSource) => {
  const steps = new Map<string, number>();
  const byDivision = new Map<string | null, StandingsSubject[]>();
  for (const subject of source.subjects) {
    const list = byDivision.get(subject.divisionId) ?? [];
    list.push(subject);
    byDivision.set(subject.divisionId, list);
  }
  for (const [divisionId, subjects] of byDivision) {
    const floor = stepFloorFor(source, divisionId);
    const existing = subjects.filter(
      (subject) =>
        subject.ladderStep !== null && subject.ladderStep !== undefined
    );
    for (const subject of existing) {
      steps.set(
        subject.subjectId,
        clampStep(subject.ladderStep ?? floor, floor)
      );
    }
    const newcomers = subjects.filter(
      (subject) =>
        subject.ladderStep === null || subject.ladderStep === undefined
    );
    if (existing.length === 0) {
      const seeded = newcomers
        .map((subject, index) => ({ index, subject }))
        .toSorted(
          (left, right) =>
            (right.subject.rating ?? Number.NEGATIVE_INFINITY) -
              (left.subject.rating ?? Number.NEGATIVE_INFINITY) ||
            (left.subject.seedIndex ?? left.index) -
              (right.subject.seedIndex ?? right.index) ||
            left.subject.subjectId.localeCompare(right.subject.subjectId)
        );
      for (const [seedIndex, { subject }] of seeded.entries()) {
        steps.set(
          subject.subjectId,
          initialLadderStep({ floor, seedIndex, total: seeded.length })
        );
      }
      continue;
    }
    const newcomerStep = placeNewcomerStep({
      existingSteps: existing.map(
        (subject) => steps.get(subject.subjectId) ?? floor
      ),
      floor,
    });
    for (const subject of newcomers) {
      steps.set(subject.subjectId, newcomerStep);
    }
  }
  return steps;
};

/** Sorts each division with the league's sort and assigns 1-based ranks. */
const rankByDivision = (
  rows: ComputedStanding[],
  source: StandingsSource
): ComputedStanding[] => {
  const comparator = compareStandings(
    source.league.standingsSort,
    source.league.containerType
  );
  const divisionOrder = new Map(
    source.divisions.map((division) => [division.id, division.sortOrder])
  );
  const groups = new Map<string | null, ComputedStanding[]>();
  for (const row of rows) {
    const list = groups.get(row.divisionId) ?? [];
    list.push(row);
    groups.set(row.divisionId, list);
  }
  const orderedGroups = [...groups.entries()].toSorted(
    ([left], [right]) =>
      (divisionOrder.get(left ?? "") ?? Number.MAX_SAFE_INTEGER) -
        (divisionOrder.get(right ?? "") ?? Number.MAX_SAFE_INTEGER) ||
      (left ?? "").localeCompare(right ?? "")
  );
  return orderedGroups.flatMap(([, group]) =>
    group
      .toSorted((a, b) => comparator(a, b))
      .map((row, index) => ({ ...row, rank: index + 1 }))
  );
};

/**
 * Season standings per division. Only completed sessions count unless a
 * live preview asks for the active one. Ladders aggregate stats over the
 * most recent `ladderRollingCap` counted sessions; participation always
 * uses every completed session.
 */
export const computeSeasonStandings = (
  source: StandingsSource,
  options: StandingsOptions = {}
): ComputedStanding[] => {
  const isLadder = source.league.containerType === "ladder";
  const extraIds = new Set(options.includeSessionIds);
  const completed = source.sessions.filter(
    (session) => session.status === "completed"
  );
  const counted = source.sessions.filter(
    (session) =>
      session.status === "completed" ||
      extraIds.has(session.id) ||
      (options.includeActiveSession === true && session.status === "active")
  );
  const statSessions = isLadder
    ? counted
        .toSorted((a, b) => b.sessionNumber - a.sessionNumber)
        .slice(0, Math.max(0, source.league.ladderRollingCap))
    : counted;
  const statSessionIds = new Set(statSessions.map((session) => session.id));
  const completedIds = new Set(completed.map((session) => session.id));
  const sessionDate = new Map(
    source.sessions.map((session) => [session.id, session.scheduledAt])
  );

  const tallies = new Map<string, Tally>();
  const played = new Map<string, Set<string>>();
  const subjectIds = new Set(
    source.subjects.map((subject) => subject.subjectId)
  );
  const markPlayed = (subjectId: string, sessionId: string) => {
    if (!(subjectIds.has(subjectId) && completedIds.has(sessionId))) {
      return;
    }
    const set = played.get(subjectId) ?? new Set<string>();
    set.add(sessionId);
    played.set(subjectId, set);
  };

  const subjectTypes = new Set(source.subjects.map((s) => s.subjectType));
  for (const matchup of source.matchups) {
    for (const subjectType of subjectTypes) {
      const sides = sidesFor(matchup, subjectType);
      if (matchup.status !== "void") {
        for (const id of [...sides.a, ...sides.b]) {
          markPlayed(id, matchup.sessionId);
        }
      }
      if (
        !(
          CREDITED_STATUSES.has(matchup.status) &&
          statSessionIds.has(matchup.sessionId)
        )
      ) {
        continue;
      }
      const playedAt =
        matchup.completedAt ?? sessionDate.get(matchup.sessionId) ?? null;
      for (const side of ["a", "b"] as const) {
        for (const id of sides[side]) {
          if (!subjectIds.has(id)) {
            continue;
          }
          const tally = tallies.get(id) ?? emptyTally();
          creditSide(tally, matchup, side, playedAt);
          tallies.set(id, tally);
        }
      }
    }
  }
  // Anyone present that night attended, even if they sat out every round.
  for (const checkIn of source.checkIns ?? []) {
    if (checkIn.status !== "withdrawn") {
      markPlayed(checkIn.userId, checkIn.sessionId);
    }
  }

  const steps = isLadder
    ? resolveLadderSteps(source)
    : new Map<string, number>();
  const rows: ComputedStanding[] = source.subjects.map((subject) => {
    const tally = tallies.get(subject.subjectId) ?? emptyTally();
    const matches = tally.matchesWon + tally.matchesLost + tally.matchesTied;
    const pointDiff = tally.pointsFor - tally.pointsAgainst;
    const sessionsHeld = completed.filter((session) =>
      inDivision(session.divisionId, subject.divisionId)
    ).length;
    const sessionsPlayed = played.get(subject.subjectId)?.size ?? 0;
    const participation = participationFor({
      graceSessions: source.league.participationGraceSessions,
      minPct: source.league.participationMinPct,
      sessionsHeld,
      sessionsPlayed,
    });
    return {
      avgPointDiff: matches > 0 ? pointDiff / matches : 0,
      displayName: subject.displayName,
      divisionId: subject.divisionId,
      eligible: participation.eligible,
      gamesLost: tally.gamesLost,
      gamesWon: tally.gamesWon,
      ladderStep: isLadder ? (steps.get(subject.subjectId) ?? null) : null,
      lastPlayedAt: tally.lastPlayedAt,
      matchesLost: tally.matchesLost,
      matchesTied: tally.matchesTied,
      matchesWon: tally.matchesWon,
      participationPct: participation.participationPct,
      pointDiff,
      pointsAgainst: tally.pointsAgainst,
      pointsFor: tally.pointsFor,
      previousStep: isLadder ? (subject.previousStep ?? null) : null,
      rank: 0,
      sessionsEligible: participation.sessionsEligible,
      sessionsPlayed,
      stepDelta: isLadder ? (subject.stepDelta ?? null) : null,
      subjectId: subject.subjectId,
      subjectType: subject.subjectType,
      winPct: tally.matchesWon / Math.max(1, matches),
    };
  });

  return rankByDivision(rows, source);
};

export interface PoolStandingRow {
  poolLabel: string;
  subjectId: string;
  displayName: string;
  rankInPool: number;
  wins: number;
  losses: number;
  winPct: number;
  avgPointDiff: number;
  pointsFor: number;
  eligible: boolean;
}

interface PoolGroup {
  poolLabel: string;
  teamIds: string[];
}

const seedOrderMap = (seedOrder: readonly string[]) => {
  const order = new Map<string, number>();
  for (const [index, id] of seedOrder.entries()) {
    if (!order.has(id)) {
      order.set(id, index);
    }
  }
  return order;
};

const comparePoolRows = (
  a: PoolStandingRow,
  b: PoolStandingRow,
  order: Map<string, number>,
  compareWins = true
): number =>
  (compareWins ? b.wins - a.wins : 0) ||
  b.winPct - a.winPct ||
  b.avgPointDiff - a.avgPointDiff ||
  b.pointsFor - a.pointsFor ||
  (order.get(a.subjectId) ?? Number.MAX_SAFE_INTEGER) -
    (order.get(b.subjectId) ?? Number.MAX_SAFE_INTEGER) ||
  a.subjectId.localeCompare(b.subjectId);

/**
 * Ranks every team inside its pool using only the supplied standings rows
 * (callers pass a session-scoped source for pool play). Ineligible teams keep
 * their ranked position but are omitted unless `includeIneligible` is true.
 */
export const computePoolStandings = (args: {
  pools: PoolGroup[];
  standings: ComputedStanding[];
  includeIneligible: boolean;
  /** Plan seed order, used as the deterministic tiebreaker after points. */
  seedOrder?: string[];
}): { poolLabel: string; rows: PoolStandingRow[] }[] => {
  const bySubject = new Map(args.standings.map((row) => [row.subjectId, row]));
  const order = seedOrderMap(
    args.seedOrder ?? args.pools.flatMap((pool) => pool.teamIds)
  );
  return args.pools.map((pool) => {
    const seen = new Set<string>();
    const ranked: PoolStandingRow[] = [];
    for (const subjectId of pool.teamIds) {
      if (seen.has(subjectId)) {
        continue;
      }
      seen.add(subjectId);
      const standing = bySubject.get(subjectId);
      if (!standing) {
        continue;
      }
      ranked.push({
        avgPointDiff: standing.avgPointDiff,
        displayName: standing.displayName,
        eligible: standing.eligible,
        losses: standing.matchesLost,
        pointsFor: standing.pointsFor,
        poolLabel: pool.poolLabel,
        rankInPool: 0,
        subjectId,
        winPct: standing.winPct,
        wins: standing.matchesWon,
      });
    }
    ranked.sort((a, b) => comparePoolRows(a, b, order));
    const rows = ranked
      .map((row, index) => ({ ...row, rankInPool: index + 1 }))
      .filter((row) => args.includeIneligible || row.eligible);
    return { poolLabel: pool.poolLabel, rows };
  });
};

export type PoolQualifierResult =
  | {
      ok: true;
      pools: { poolLabel: string; rows: PoolStandingRow[] }[];
      qualifiers: {
        subjectId: string;
        poolLabel: string;
        rankInPool: number;
      }[];
      totalQualifiers: number;
    }
  | {
      ok: false;
      code: "NOT_ENOUGH_ELIGIBLE" | "PER_POOL_INVALID" | "TOO_MANY_QUALIFIERS";
      message: string;
      details?: Record<string, unknown>;
    };

/**
 * Selects the top `perPool` from each pool in rank tiers: every winner first,
 * then every runner-up, and so on. Within a tier the pools are ordered by the
 * pool comparator so the bracket seed order is deterministic.
 */
export const poolQualifiers = (args: {
  pools: PoolGroup[];
  standings: ComputedStanding[];
  perPool: number;
  includeIneligible: boolean;
  seedOrder: string[];
}): PoolQualifierResult => {
  if (!Number.isInteger(args.perPool) || args.perPool < 1 || args.perPool > 8) {
    return {
      code: "PER_POOL_INVALID",
      details: { perPool: args.perPool },
      message: "perPool must be an integer between 1 and 8.",
      ok: false,
    };
  }
  const pools = computePoolStandings({
    includeIneligible: args.includeIneligible,
    pools: args.pools,
    seedOrder: args.seedOrder,
    standings: args.standings,
  });
  const order = seedOrderMap(args.seedOrder);
  const qualifiers: {
    subjectId: string;
    poolLabel: string;
    rankInPool: number;
  }[] = [];
  for (let rank = 1; rank <= args.perPool; rank += 1) {
    // Cross-pool tiers use winPct/avgPointDiff/pointsFor/seedOrder/subjectId
    // (A.5 step 5); win counts can differ when pools have unequal sizes.
    const tier = pools
      .flatMap((pool) => pool.rows.filter((row) => row.rankInPool === rank))
      .toSorted((a, b) => comparePoolRows(a, b, order, false));
    for (const row of tier) {
      qualifiers.push({
        poolLabel: row.poolLabel,
        rankInPool: rank,
        subjectId: row.subjectId,
      });
    }
  }
  const totalQualifiers = qualifiers.length;
  if (totalQualifiers < MIN_POOL_QUALIFIERS) {
    return {
      code: "NOT_ENOUGH_ELIGIBLE",
      details: { totalQualifiers },
      message: `Only ${totalQualifiers} eligible for the playoff field.`,
      ok: false,
    };
  }
  if (totalQualifiers > MAX_PLAYOFF_QUALIFIERS) {
    return {
      code: "TOO_MANY_QUALIFIERS",
      details: { maximum: MAX_PLAYOFF_QUALIFIERS, totalQualifiers },
      message: `Pool qualifiers produce ${totalQualifiers} entrants; the maximum is ${MAX_PLAYOFF_QUALIFIERS}.`,
      ok: false,
    };
  }
  return { ok: true, pools, qualifiers, totalQualifiers };
};

export interface LadderMove {
  userId: string;
  fromStep: number;
  toStep: number;
  /** fromStep - toStep: positive means the player climbed. */
  delta: number;
  podIndex: number;
  finishRank: number;
  reason: "up_down_move" | "hold_incomplete";
}

export interface LadderSessionMatchup {
  sideAPlayers: string[];
  sideBPlayers: string[];
  winnerSide: "a" | "b" | null;
  sideAPoints: number;
  sideBPoints: number;
  status: MatchupStatus;
}

interface PodPlacement {
  userId: string;
  matchWins: number;
  pointDiff: number;
  seedStep: number;
  headToHeadWins: number;
  played: number;
}

const tallyPod = (
  memberUserIds: string[],
  matchups: LadderSessionMatchup[],
  currentSteps: Record<string, number>,
  stepFloor: number
) => {
  const members = new Set(memberUserIds);
  const placements = new Map<string, PodPlacement>(
    memberUserIds.map((userId) => [
      userId,
      {
        headToHeadWins: 0,
        matchWins: 0,
        played: 0,
        pointDiff: 0,
        seedStep: currentSteps[userId] ?? stepFloor,
        userId,
      },
    ])
  );
  const podMatchups = matchups.filter(
    (matchup) =>
      CREDITED_STATUSES.has(matchup.status) &&
      [...matchup.sideAPlayers, ...matchup.sideBPlayers].every((id) =>
        members.has(id)
      )
  );
  for (const matchup of podMatchups) {
    for (const side of ["a", "b"] as const) {
      const players =
        side === "a" ? matchup.sideAPlayers : matchup.sideBPlayers;
      const diff =
        side === "a"
          ? matchup.sideAPoints - matchup.sideBPoints
          : matchup.sideBPoints - matchup.sideAPoints;
      for (const userId of players) {
        const placement = placements.get(userId);
        if (!placement) {
          continue;
        }
        placement.played += 1;
        placement.pointDiff += diff;
        if (matchup.winnerSide === side) {
          placement.matchWins += 1;
        }
      }
    }
  }
  return { placements: [...placements.values()], podMatchups };
};

/** Head-to-head wins against the other members of a tie group. */
const headToHead = (
  group: PodPlacement[],
  podMatchups: LadderSessionMatchup[]
) => {
  const tied = new Set(group.map((placement) => placement.userId));
  for (const placement of group) {
    placement.headToHeadWins = 0;
    for (const matchup of podMatchups) {
      if (matchup.winnerSide === null) {
        continue;
      }
      const own =
        matchup.winnerSide === "a"
          ? matchup.sideAPlayers
          : matchup.sideBPlayers;
      const beaten =
        matchup.winnerSide === "a"
          ? matchup.sideBPlayers
          : matchup.sideAPlayers;
      if (own.includes(placement.userId) && beaten.some((id) => tied.has(id))) {
        placement.headToHeadWins += 1;
      }
    }
  }
};

const rankPod = (
  placements: PodPlacement[],
  podMatchups: LadderSessionMatchup[]
): PodPlacement[] => {
  const groups = new Map<string, PodPlacement[]>();
  for (const placement of placements) {
    const key = `${placement.matchWins}:${placement.pointDiff}`;
    const group = groups.get(key) ?? [];
    group.push(placement);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    if (group.length > 1) {
      headToHead(group, podMatchups);
    }
  }
  return placements.toSorted(
    (a, b) =>
      b.matchWins - a.matchWins ||
      b.pointDiff - a.pointDiff ||
      b.headToHeadWins - a.headToHeadWins ||
      a.seedStep - b.seedStep ||
      a.userId.localeCompare(b.userId)
  );
};

/**
 * End-of-night ladder movement. In each pod the top `moveUpCount` (default:
 * top half) move up one Step and the bottom `moveDownCount` move down one,
 * clamped to 1..stepFloor. A pod where someone didn't play holds everyone
 * unless `forceIncomplete`.
 */
export const computeLadderMoves = (args: {
  pods: { podIndex: number; memberUserIds: string[] }[];
  sessionMatchups: LadderSessionMatchup[];
  currentSteps: Record<string, number>;
  stepFloor: number;
  moveUpCount?: number;
  moveDownCount?: number;
  forceIncomplete?: boolean;
}): LadderMove[] => {
  const moves: LadderMove[] = [];
  for (const pod of args.pods) {
    const size = pod.memberUserIds.length;
    if (size === 0) {
      continue;
    }
    const { placements, podMatchups } = tallyPod(
      pod.memberUserIds,
      args.sessionMatchups,
      args.currentSteps,
      args.stepFloor
    );
    const incomplete =
      size < 2 || placements.some((placement) => placement.played === 0);
    const ranked = rankPod(placements, podMatchups);
    const upCount = Math.min(args.moveUpCount ?? Math.ceil(size / 2), size);
    const downCount = Math.min(
      args.moveDownCount ?? Math.floor(size / 2),
      size - upCount
    );
    for (const [index, placement] of ranked.entries()) {
      const fromStep = clampStep(placement.seedStep, args.stepFloor);
      let toStep = fromStep;
      const hold = incomplete && !args.forceIncomplete;
      if (!hold && index < upCount) {
        toStep = clampStep(fromStep - 1, args.stepFloor);
      } else if (!hold && index >= size - downCount) {
        toStep = clampStep(fromStep + 1, args.stepFloor);
      }
      moves.push({
        delta: fromStep - toStep,
        finishRank: index + 1,
        fromStep,
        podIndex: pod.podIndex,
        reason: hold ? "hold_incomplete" : "up_down_move",
        toStep,
        userId: placement.userId,
      });
    }
  }
  return moves;
};

export type StepDirection = "up" | "down" | "held";

/**
 * Plain-English Step change: "Step 4 → Step 2 (+2)", "Step 4 → Step 6 (-2)",
 * or "Step 4 (held)".
 */
export const formatStepDelta = (args: {
  fromStep: number;
  toStep: number;
  held?: boolean;
}): { text: string; direction: StepDirection; delta: number } => {
  const delta = args.fromStep - args.toStep;
  if (args.held || delta === 0) {
    return {
      delta: 0,
      direction: "held",
      text: `Step ${args.fromStep} (held)`,
    };
  }
  const sign = delta > 0 ? "+" : "-";
  return {
    delta,
    direction: delta > 0 ? "up" : "down",
    text: `Step ${args.fromStep} → Step ${args.toStep} (${sign}${Math.abs(delta)})`,
  };
};
