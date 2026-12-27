import type { createDb } from "@rallycaststv/db";
import { user } from "@rallycaststv/db/schema/auth";
import type { league } from "@rallycaststv/db/schema/leagues";
import {
  leagueCheckIn,
  leagueDivision,
  leagueRosterMember,
  leagueSession,
  leagueSessionMatchup,
  leagueSessionMatchupPlayer,
  leagueTeam,
} from "@rallycaststv/db/schema/leagues";
import { and, desc, eq, inArray } from "drizzle-orm";

import {
  parsePlanState,
  resolveLeagueSessionFormat,
  standingsSubjectType,
} from "./persist-standings";
import { LEAGUE_DEFAULT_SORT } from "./presets";
import { countGames, parseGamesJson } from "./scoring";
import { computeSeasonStandings, poolQualifiers } from "./standings";
import type {
  ComputedStanding,
  PoolStandingRow,
  StandingsMatchup,
  StandingsSource,
  StandingsSubject,
  SubjectType,
} from "./standings";
import type { MatchupStatus } from "./types";

type Db = ReturnType<typeof createDb>;
type LeagueRecord = typeof league.$inferSelect;
type SessionRecord = typeof leagueSession.$inferSelect;
type TeamRecord = typeof leagueTeam.$inferSelect;
type DivisionRecord = typeof leagueDivision.$inferSelect;

interface PoolRosterRow {
  member: typeof leagueRosterMember.$inferSelect;
  name: string;
}

export interface PoolGroup {
  poolLabel: string;
  teamIds: string[];
}

export interface PoolStandingsGroup {
  poolLabel: string;
  rows: PoolStandingRow[];
}

export interface SelectedPoolSession {
  pools: PoolGroup[];
  seedOrder: string[];
  session: SessionRecord;
}

export type PoolErrorCode =
  | "DIVISION_REQUIRED"
  | "NO_COMPLETED_POOL_SESSION"
  | "NOT_ENOUGH_ELIGIBLE"
  | "PER_POOL_INVALID"
  | "QUALIFIER_MODE_NOT_SUPPORTED"
  | "TOO_MANY_QUALIFIERS";

export type PoolResolution =
  | {
      ok: true;
      pools: PoolGroup[];
      poolRows: PoolStandingsGroup[];
      qualifiers: {
        subjectId: string;
        poolLabel: string;
        rankInPool: number;
      }[];
      seedOrder: string[];
      session: SessionRecord;
      standings: ComputedStanding[];
      totalQualifiers: number;
    }
  | {
      ok: false;
      code: PoolErrorCode;
      message: string;
      details?: Record<string, unknown>;
    };

const QUERY_ID_CHUNK = 45;

const chunkIds = (ids: string[]): string[][] => {
  const unique = [...new Set(ids)];
  const chunks: string[][] = [];
  for (let index = 0; index < unique.length; index += QUERY_ID_CHUNK) {
    chunks.push(unique.slice(index, index + QUERY_ID_CHUNK));
  }
  return chunks;
};

const parsePoolPlan = (
  rawPlan: string | null
): { pools: PoolGroup[]; seedOrder: string[] } | null => {
  const plan = parsePlanState(rawPlan);
  if (!plan || !Array.isArray(plan.pools) || plan.pools.length === 0) {
    return null;
  }
  const pools: PoolGroup[] = [];
  for (const pool of plan.pools) {
    if (
      !pool ||
      typeof pool.poolLabel !== "string" ||
      !Array.isArray(pool.teamIds)
    ) {
      continue;
    }
    const teamIds = pool.teamIds.filter((id) => typeof id === "string");
    if (teamIds.length > 0) {
      pools.push({ poolLabel: pool.poolLabel, teamIds });
    }
  }
  if (pools.length === 0) {
    return null;
  }
  const planSeedOrder = Array.isArray(plan.seedOrder)
    ? plan.seedOrder.filter((id) => typeof id === "string")
    : [];
  return {
    pools,
    seedOrder:
      planSeedOrder.length > 0
        ? planSeedOrder
        : pools.flatMap((pool) => pool.teamIds),
  };
};

const creditableStatus = (
  status: (typeof leagueSessionMatchup.$inferSelect)["status"]
): MatchupStatus => (status === "disputed" ? "in_progress" : status);

/**
 * Session-scoped standings source for pool play: only this completed session's
 * credited matchups count, and only the teams named in `poolTeamIds` are
 * loaded. Matchup ids are chunked before the player lookup to keep every
 * query well under D1's bind limit.
 */
interface PoolMemberInfo {
  displayName: string;
  divisionId: string | null;
}

const loadPoolSessionStandings = async (args: {
  db: Db;
  divisions: DivisionRecord[];
  members: Map<string, PoolMemberInfo>;
  poolTeamIds: string[];
  record: LeagueRecord;
  session: SessionRecord;
  subjectType: SubjectType;
  teams: Map<string, TeamRecord>;
}): Promise<ComputedStanding[]> => {
  const allMatchups = await args.db
    .select()
    .from(leagueSessionMatchup)
    .where(eq(leagueSessionMatchup.sessionId, args.session.id));
  // Only credited results belong in the pool source; a scheduled or disputed
  // row in a completed session must not count as attendance or a result.
  const matchups = allMatchups.filter(
    (matchup) => matchup.status === "completed" || matchup.status === "forfeit"
  );
  const playerChunks = await Promise.all(
    chunkIds(matchups.map((matchup) => matchup.id)).map((ids) =>
      args.db
        .select({
          matchupId: leagueSessionMatchupPlayer.matchupId,
          side: leagueSessionMatchupPlayer.side,
          slot: leagueSessionMatchupPlayer.slot,
          userId: leagueSessionMatchupPlayer.userId,
        })
        .from(leagueSessionMatchupPlayer)
        .where(inArray(leagueSessionMatchupPlayer.matchupId, ids))
    )
  );
  const players = playerChunks.flat();
  const playersByMatchup = new Map<string, typeof players>();
  for (const player of players) {
    const list = playersByMatchup.get(player.matchupId) ?? [];
    list.push(player);
    playersByMatchup.set(player.matchupId, list);
  }
  const sidePlayers = (matchupId: string, side: "a" | "b") =>
    (playersByMatchup.get(matchupId) ?? [])
      .filter((player) => player.side === side)
      .toSorted((a, b) => a.slot - b.slot)
      .map((player) => player.userId);

  const checkIns = await args.db
    .select({
      sessionId: leagueCheckIn.sessionId,
      status: leagueCheckIn.status,
      userId: leagueCheckIn.userId,
    })
    .from(leagueCheckIn)
    .where(eq(leagueCheckIn.sessionId, args.session.id));

  const standingsMatchups: StandingsMatchup[] = matchups.map((matchup) => {
    const games = countGames(parseGamesJson(matchup.gamesJson));
    return {
      completedAt: matchup.completedAt ?? null,
      divisionId: matchup.divisionId ?? null,
      gamesWonA: games.gamesWonA,
      gamesWonB: games.gamesWonB,
      id: matchup.id,
      roundNumber: matchup.roundNumber,
      sessionId: matchup.sessionId,
      sessionNumber: args.session.sessionNumber,
      sideALabel: matchup.sideALabel ?? null,
      sideAPlayers: sidePlayers(matchup.id, "a"),
      sideAPoints: matchup.sideAScore ?? null,
      sideATeamId: matchup.sideATeamId ?? null,
      sideBLabel: matchup.sideBLabel ?? null,
      sideBPlayers: sidePlayers(matchup.id, "b"),
      sideBPoints: matchup.sideBScore ?? null,
      sideBTeamId: matchup.sideBTeamId ?? null,
      status: creditableStatus(matchup.status),
      winnerSide: matchup.winnerSide ?? null,
    };
  });

  const subjects: StandingsSubject[] = [];
  for (const [index, subjectId] of [...new Set(args.poolTeamIds)].entries()) {
    if (args.subjectType === "team") {
      const team = args.teams.get(subjectId);
      if (!team) {
        continue;
      }
      subjects.push({
        displayName: team.name,
        divisionId: team.divisionId ?? null,
        seedIndex: index,
        subjectId: team.id,
        subjectType: "team",
      });
    } else {
      const member = args.members.get(subjectId);
      if (!member) {
        continue;
      }
      subjects.push({
        displayName: member.displayName,
        divisionId: member.divisionId,
        seedIndex: index,
        subjectId,
        subjectType: "user",
      });
    }
  }

  const source: StandingsSource = {
    checkIns,
    divisions: args.divisions.map((division) => ({
      id: division.id,
      ladderStepFloor: division.ladderStepFloor ?? null,
      name: division.name,
      sortOrder: division.sortOrder,
    })),
    league: {
      containerType: args.record.containerType,
      id: args.record.id,
      ladderRollingCap: 0,
      ladderStepFloor: 1,
      matchupType: args.record.matchupType,
      participationGraceSessions: args.record.participationGraceSessions,
      participationMinPct: args.record.participationMinPct,
      sessionFormat: "pool_play",
      standingsSort: [...LEAGUE_DEFAULT_SORT],
    },
    matchups: standingsMatchups,
    sessions: [
      {
        divisionId: args.session.divisionId ?? null,
        id: args.session.id,
        scheduledAt: args.session.scheduledAt,
        sessionNumber: args.session.sessionNumber,
        status: "completed",
      },
    ],
    subjects,
  };
  return computeSeasonStandings(source);
};

const notSupported = (): PoolResolution => ({
  code: "QUALIFIER_MODE_NOT_SUPPORTED",
  message: "Pool qualifiers are only available for league pool-play sessions.",
  ok: false,
});

const divisionRequired = (): PoolResolution => ({
  code: "DIVISION_REQUIRED",
  message: "This league has divisions. Pick one to seed its playoffs.",
  ok: false,
});

const buildActiveSubjectIds = (args: {
  rosterRows: PoolRosterRow[];
  subjectType: SubjectType;
  teams: TeamRecord[];
}): Set<string> => {
  if (args.subjectType === "team") {
    return new Set(
      args.teams.filter((team) => team.active).map((team) => team.id)
    );
  }
  return new Set(
    args.rosterRows
      .filter(({ member }) => member.active)
      .map(({ member }) => member.userId)
  );
};

const isMultiDivisionLeague = (args: {
  activeSubjectIds: Set<string>;
  candidates: SelectedPoolSession[];
  subjectDivision: Map<string, string | null>;
}): boolean => {
  const pooledSubjectIds = new Set(
    args.candidates.flatMap((candidate) =>
      candidate.pools.flatMap((pool) => pool.teamIds)
    )
  );
  const divisions = new Set<string | null>();
  for (const [subjectId, divisionId] of args.subjectDivision) {
    if (
      args.activeSubjectIds.has(subjectId) ||
      pooledSubjectIds.has(subjectId)
    ) {
      divisions.add(divisionId);
    }
  }
  if (divisions.size > 1) {
    return true;
  }
  const sessionDivisions = new Set<string>();
  for (const candidate of args.candidates) {
    if (candidate.session.divisionId) {
      sessionDivisions.add(candidate.session.divisionId);
    }
  }
  return sessionDivisions.size > 1;
};

const requiresDivision = (args: {
  activeSubjectIds: Set<string>;
  candidates: SelectedPoolSession[];
  divisionId: string | null;
  subjectDivision: Map<string, string | null>;
}): boolean =>
  args.divisionId === null &&
  args.candidates.length > 0 &&
  isMultiDivisionLeague(args);

const buildSubjectDivisions = (args: {
  members: Map<string, PoolMemberInfo>;
  subjectType: SubjectType;
  teams: TeamRecord[];
}): Map<string, string | null> => {
  const subjectDivision = new Map<string, string | null>();
  if (args.subjectType === "team") {
    for (const team of args.teams) {
      subjectDivision.set(team.id, team.divisionId ?? null);
    }
  } else {
    for (const [userId, member] of args.members) {
      subjectDivision.set(userId, member.divisionId);
    }
  }
  return subjectDivision;
};

const selectPoolSession = (args: {
  candidates: SelectedPoolSession[];
  divisionId: string | null;
  subjectDivision: Map<string, string | null>;
}): SelectedPoolSession | null => {
  if (args.divisionId === null) {
    return args.candidates[0] ?? null;
  }
  const { divisionId } = args;
  const exact =
    args.candidates.find(
      (candidate) => candidate.session.divisionId === divisionId
    ) ?? null;
  if (exact) {
    return exact;
  }
  // League-wide pool sessions still belong to a division through the
  // subjects in their pools; narrow the pools to that division.
  for (const candidate of args.candidates) {
    if (candidate.session.divisionId !== null) {
      continue;
    }
    const pools = candidate.pools
      .map((pool) => ({
        poolLabel: pool.poolLabel,
        teamIds: pool.teamIds.filter(
          (teamId) => args.subjectDivision.get(teamId) === divisionId
        ),
      }))
      .filter((pool) => pool.teamIds.length > 0);
    if (pools.length > 0) {
      return { ...candidate, pools };
    }
  }
  return null;
};

/**
 * Finds the latest completed pool session, computes pool standings from that
 * session's matchups only, and resolves the qualifiers for the requested
 * division and per-pool cutoff.
 */
export const resolvePoolQualifiers = async (args: {
  db: Db;
  divisionId: string | null;
  includeIneligible: boolean;
  perPool: number;
  record: LeagueRecord;
}): Promise<PoolResolution> => {
  if (args.record.containerType !== "league") {
    return notSupported();
  }
  if (!Number.isInteger(args.perPool) || args.perPool < 1 || args.perPool > 8) {
    return {
      code: "PER_POOL_INVALID",
      details: { perPool: args.perPool },
      message: "perPool must be an integer between 1 and 8.",
      ok: false,
    };
  }
  const leagueFormat = resolveLeagueSessionFormat(args.record);
  const subjectType = standingsSubjectType(args.record);
  const [sessions, teams, divisions, rosterRows] = await Promise.all([
    args.db
      .select()
      .from(leagueSession)
      .where(
        and(
          eq(leagueSession.leagueId, args.record.id),
          eq(leagueSession.status, "completed")
        )
      )
      .orderBy(
        desc(leagueSession.scheduledAt),
        desc(leagueSession.sessionNumber)
      ),
    args.db
      .select()
      .from(leagueTeam)
      .where(eq(leagueTeam.leagueId, args.record.id)),
    args.db
      .select()
      .from(leagueDivision)
      .where(eq(leagueDivision.leagueId, args.record.id)),
    subjectType === "user"
      ? args.db
          .select({ member: leagueRosterMember, name: user.name })
          .from(leagueRosterMember)
          .innerJoin(user, eq(leagueRosterMember.userId, user.id))
          .where(eq(leagueRosterMember.leagueId, args.record.id))
      : Promise.resolve([] as PoolRosterRow[]),
  ]);
  const members = new Map<string, PoolMemberInfo>(
    rosterRows.map(({ member, name }) => [
      member.userId,
      {
        displayName: member.displayName || name,
        divisionId: member.divisionId ?? null,
      },
    ])
  );

  const candidates: SelectedPoolSession[] = [];
  for (const session of sessions) {
    const effectiveFormat = session.sessionFormat ?? leagueFormat;
    if (effectiveFormat !== "pool_play") {
      continue;
    }
    const parsed = parsePoolPlan(session.planJson);
    if (parsed) {
      candidates.push({ ...parsed, session });
    }
  }

  const subjectDivision = buildSubjectDivisions({
    members,
    subjectType,
    teams,
  });
  const activeSubjectIds = buildActiveSubjectIds({
    rosterRows,
    subjectType,
    teams,
  });
  if (
    requiresDivision({
      activeSubjectIds,
      candidates,
      divisionId: args.divisionId,
      subjectDivision,
    })
  ) {
    return divisionRequired();
  }
  const selected = selectPoolSession({
    candidates,
    divisionId: args.divisionId,
    subjectDivision,
  });

  if (!selected) {
    const hasPoolFormat =
      leagueFormat === "pool_play" ||
      sessions.some(
        (session) => (session.sessionFormat ?? leagueFormat) === "pool_play"
      );
    if (!hasPoolFormat) {
      return notSupported();
    }
    return {
      code: "NO_COMPLETED_POOL_SESSION",
      message: "Complete a pool-play session before seeding pool qualifiers.",
      ok: false,
    };
  }

  const teamMap = new Map(teams.map((team) => [team.id, team]));
  const poolTeamIds = selected.pools.flatMap((pool) => pool.teamIds);
  const standings = await loadPoolSessionStandings({
    db: args.db,
    divisions,
    members,
    poolTeamIds,
    record: args.record,
    session: selected.session,
    subjectType,
    teams: teamMap,
  });
  const qualification = poolQualifiers({
    includeIneligible: args.includeIneligible,
    perPool: args.perPool,
    pools: selected.pools,
    seedOrder: selected.seedOrder,
    standings,
  });
  if (!qualification.ok) {
    return qualification;
  }
  return {
    ok: true,
    poolRows: qualification.pools,
    pools: selected.pools,
    qualifiers: qualification.qualifiers,
    seedOrder: selected.seedOrder,
    session: selected.session,
    standings,
    totalQualifiers: qualification.totalQualifiers,
  };
};
