import type { createDb } from "@rallycaststv/db";
import { user } from "@rallycaststv/db/schema/auth";
import {
  league,
  leagueCheckIn,
  leagueDivision,
  leagueLadderStepHistory,
  leagueRosterMember,
  leagueSession,
  leagueSessionMatchup,
  leagueSessionMatchupPlayer,
  leagueStanding,
  leagueTeam,
} from "@rallycaststv/db/schema/leagues";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

import { createId } from "../ids";
import {
  D1_SAFE_BIND_LIMIT,
  LADDER_HISTORY_INSERT_CHUNK,
  LEAGUE_STANDING_INSERT_CHUNK,
} from "./chunks";
import {
  LADDER_DEFAULT_SORT,
  LEAGUE_DEFAULT_SORT,
  PRESETS,
  legacyFormatToModern,
} from "./presets";
import { countGames, parseGamesJson } from "./scoring";
import {
  clampStep,
  compareStandings,
  computeLadderMoves,
  computeSeasonStandings,
  stepFloorFor,
} from "./standings";
import type {
  ComputedStanding,
  LadderMove,
  LadderSessionMatchup,
  StandingsMatchup,
  StandingsSource,
  StandingsSubject,
  SubjectType,
} from "./standings";
import type {
  MatchupStatus,
  SessionFormat,
  SessionPlanState,
  SessionStatus,
  StandingSortKey,
} from "./types";

type Db = ReturnType<typeof createDb>;
type LeagueRecord = typeof league.$inferSelect;
type SessionRecord = typeof leagueSession.$inferSelect;
type StandingRecord = typeof leagueStanding.$inferSelect;
type BatchStatements = [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]];

// Disputed results aren't credited, so they block a normal end like
// unfinished matchups and are voided by a forced end.
const PENDING_MATCHUP_STATUSES: (typeof leagueSessionMatchup.$inferSelect)["status"][] =
  ["scheduled", "in_progress", "disputed"];

/** Narrows a statement list to the non-empty tuple `db.batch` expects. */
export const asBatch = (statements: unknown[]): BatchStatements =>
  statements as unknown as BatchStatements;

/**
 * Chunked INSERT statements for the caller's own `db.batch`, so several
 * writes share one D1 transaction. Every row must carry the same key set and
 * `chunkSize` comes from `chunks.ts`, which keeps each statement ≤ 90 binds.
 */
export const chunkedInsertStatements = <TTable extends SQLiteTable>(
  db: Db,
  table: TTable,
  rows: readonly TTable["$inferInsert"][],
  chunkSize: number
): unknown[] => {
  const statements: unknown[] = [];
  for (let index = 0; index < rows.length; index += chunkSize) {
    statements.push(
      db.insert(table).values(rows.slice(index, index + chunkSize))
    );
  }
  return statements;
};

export const resolveLeagueSessionFormat = (
  record: Pick<LeagueRecord, "format" | "sessionFormat">
): SessionFormat =>
  record.sessionFormat ?? legacyFormatToModern(record.format).sessionFormat;

/**
 * Fixed-team presets rank teams; social, ladder and singles rank players
 * (spec 6.6 step 2).
 */
export const standingsSubjectType = (record: LeagueRecord): SubjectType =>
  PRESETS[resolveLeagueSessionFormat(record)].requiresTeams &&
  record.matchupType !== "singles"
    ? "team"
    : "user";

// Keyed by every StandingSortKey so a new key can't be forgotten here.
const SORT_KEYS: Record<StandingSortKey, true> = {
  avg_point_diff: true,
  ladder_step: true,
  last_played_at: true,
  name: true,
  points_for: true,
  sessions_played: true,
  win_pct: true,
};

const isSortKey = (value: string): value is StandingSortKey =>
  Object.hasOwn(SORT_KEYS, value);

const parseSort = (record: LeagueRecord): StandingSortKey[] => {
  const fallback =
    record.containerType === "ladder"
      ? LADDER_DEFAULT_SORT
      : LEAGUE_DEFAULT_SORT;
  const keys = record.standingsSort
    .split(",")
    .map((value) => value.trim())
    .filter(isSortKey);
  return keys.length > 0 ? keys : [...fallback];
};

export const parsePlanState = (raw: string | null): SessionPlanState | null => {
  if (!raw) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as SessionPlanState)
      : null;
  } catch {
    return null;
  }
};

const subjectKey = (subjectType: SubjectType, subjectId: string) =>
  `${subjectType}:${subjectId}`;

export interface LoadedStandings {
  source: StandingsSource;
  existing: Map<string, StandingRecord>;
}

export interface StandingsOverrides {
  /** Treat these sessions as having this status (e.g. ending tonight). */
  sessionStatus?: Map<string, SessionStatus>;
  /** Treat these matchups as void (force-ended pending matchups). */
  voidMatchupIds?: Set<string>;
}

const loadSubjects = async (
  db: Db,
  record: LeagueRecord,
  subjectType: SubjectType,
  existing: Map<string, StandingRecord>
): Promise<StandingsSubject[]> => {
  const standingFor = (id: string) => existing.get(subjectKey(subjectType, id));
  if (subjectType === "team") {
    const teams = await db
      .select()
      .from(leagueTeam)
      .where(eq(leagueTeam.leagueId, record.id));
    return teams
      .filter((team) => team.active || standingFor(team.id))
      .map((team, index) => {
        const standing = standingFor(team.id);
        return {
          displayName: team.name,
          divisionId: team.divisionId ?? null,
          ladderStep: standing?.ladderStep ?? null,
          previousStep: standing?.previousStep ?? null,
          rating: team.skill ?? null,
          seedIndex: index,
          stepDelta: standing?.stepDelta ?? null,
          subjectId: team.id,
          subjectType: "team" as const,
        };
      });
  }
  const members = await db
    .select({ member: leagueRosterMember, name: user.name })
    .from(leagueRosterMember)
    .innerJoin(user, eq(leagueRosterMember.userId, user.id))
    .where(eq(leagueRosterMember.leagueId, record.id));
  const seen = new Set<string>();
  const ordered = members.toSorted(
    (a, b) =>
      Number(b.member.active) - Number(a.member.active) ||
      (a.member.createdAt?.getTime() ?? 0) -
        (b.member.createdAt?.getTime() ?? 0)
  );
  const subjects: StandingsSubject[] = [];
  for (const [index, row] of ordered.entries()) {
    const { member } = row;
    if (seen.has(member.userId)) {
      continue;
    }
    seen.add(member.userId);
    const standing = standingFor(member.userId);
    if (!(member.active || standing)) {
      continue;
    }
    subjects.push({
      displayName: member.displayName || row.name,
      divisionId: member.divisionId ?? null,
      ladderStep: standing?.ladderStep ?? null,
      previousStep: standing?.previousStep ?? null,
      rating: member.rating ?? null,
      seedIndex: index,
      stepDelta: standing?.stepDelta ?? null,
      subjectId: member.userId,
      subjectType: "user",
    });
  }
  return subjects;
};

/** Reads everything `computeSeasonStandings` needs for one league. */
const creditableStatus = (
  status: (typeof leagueSessionMatchup.$inferSelect)["status"]
): MatchupStatus => (status === "disputed" ? "in_progress" : status);

export const loadStandingsSource = async (
  db: Db,
  record: LeagueRecord,
  overrides: StandingsOverrides = {}
): Promise<LoadedStandings> => {
  const subjectType = standingsSubjectType(record);
  const [standingRows, divisions, sessions, matchups, players, checkIns] =
    await Promise.all([
      db
        .select()
        .from(leagueStanding)
        .where(eq(leagueStanding.leagueId, record.id)),
      db
        .select()
        .from(leagueDivision)
        .where(eq(leagueDivision.leagueId, record.id)),
      db
        .select()
        .from(leagueSession)
        .where(eq(leagueSession.leagueId, record.id)),
      db
        .select()
        .from(leagueSessionMatchup)
        .where(eq(leagueSessionMatchup.leagueId, record.id)),
      db
        .select({
          matchupId: leagueSessionMatchupPlayer.matchupId,
          side: leagueSessionMatchupPlayer.side,
          slot: leagueSessionMatchupPlayer.slot,
          userId: leagueSessionMatchupPlayer.userId,
        })
        .from(leagueSessionMatchupPlayer)
        .innerJoin(
          leagueSessionMatchup,
          eq(leagueSessionMatchupPlayer.matchupId, leagueSessionMatchup.id)
        )
        .where(eq(leagueSessionMatchup.leagueId, record.id)),
      db
        .select({
          sessionId: leagueCheckIn.sessionId,
          status: leagueCheckIn.status,
          userId: leagueCheckIn.userId,
        })
        .from(leagueCheckIn)
        .where(eq(leagueCheckIn.leagueId, record.id)),
    ]);

  const existing = new Map(
    standingRows.map((row) => [subjectKey(row.subjectType, row.subjectId), row])
  );
  const subjects = await loadSubjects(db, record, subjectType, existing);
  const sessionNumber = new Map(
    sessions.map((session) => [session.id, session.sessionNumber])
  );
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
      sessionNumber: sessionNumber.get(matchup.sessionId) ?? 0,
      sideALabel: matchup.sideALabel ?? null,
      sideAPlayers: sidePlayers(matchup.id, "a"),
      sideAPoints: matchup.sideAScore ?? null,
      sideATeamId: matchup.sideATeamId ?? null,
      sideBLabel: matchup.sideBLabel ?? null,
      sideBPlayers: sidePlayers(matchup.id, "b"),
      sideBPoints: matchup.sideBScore ?? null,
      sideBTeamId: matchup.sideBTeamId ?? null,
      // A disputed result isn't credited until the organizer resolves it.
      status: overrides.voidMatchupIds?.has(matchup.id)
        ? "void"
        : creditableStatus(matchup.status),
      winnerSide: matchup.winnerSide ?? null,
    };
  });

  return {
    existing,
    source: {
      checkIns,
      divisions: divisions.map((division) => ({
        id: division.id,
        ladderStepFloor: division.ladderStepFloor ?? null,
        name: division.name,
        sortOrder: division.sortOrder,
      })),
      league: {
        containerType: record.containerType,
        id: record.id,
        ladderRollingCap: record.ladderRollingCap,
        ladderStepFloor: record.ladderStepFloor,
        matchupType: record.matchupType,
        participationGraceSessions: record.participationGraceSessions,
        participationMinPct: record.participationMinPct,
        seasonEndAt: record.seasonEndAt ?? null,
        seasonStartAt: record.seasonStartAt ?? null,
        sessionFormat: resolveLeagueSessionFormat(record),
        standingsSort: parseSort(record),
      },
      matchups: standingsMatchups,
      sessions: sessions.map((session) => ({
        divisionId: session.divisionId ?? null,
        id: session.id,
        scheduledAt: session.scheduledAt,
        sessionNumber: session.sessionNumber,
        status: overrides.sessionStatus?.get(session.id) ?? session.status,
      })),
      subjects,
    },
  };
};

/** Re-ranks each division after ladder moves changed the Steps. */
const rerank = (
  rows: ComputedStanding[],
  source: StandingsSource
): ComputedStanding[] => {
  const comparator = compareStandings(
    source.league.standingsSort,
    source.league.containerType
  );
  const groups = new Map<string | null, ComputedStanding[]>();
  for (const row of rows) {
    const list = groups.get(row.divisionId) ?? [];
    list.push(row);
    groups.set(row.divisionId, list);
  }
  return [...groups.values()].flatMap((group) =>
    group
      .toSorted((a, b) => comparator(a, b))
      .map((row, index) => ({ ...row, rank: index + 1 }))
  );
};

/**
 * Statements that replace the league's `league_standing` snapshot: one
 * delete plus chunked inserts (3 rows × 25 columns = 75 binds). Existing row
 * ids are kept so clients can rely on stable ids.
 */
export const buildStandingsStatements = (
  db: Db,
  args: {
    leagueId: string;
    rows: ComputedStanding[];
    existing: Map<string, StandingRecord>;
    now: Date;
  }
): unknown[] => {
  const values = args.rows.map((row) => ({
    avgPointDiff: row.avgPointDiff,
    divisionId: row.divisionId,
    eligible: row.eligible,
    gamesLost: row.gamesLost,
    gamesWon: row.gamesWon,
    id:
      args.existing.get(subjectKey(row.subjectType, row.subjectId))?.id ??
      createId(),
    ladderStep: row.ladderStep,
    lastPlayedAt: row.lastPlayedAt,
    leagueId: args.leagueId,
    matchesLost: row.matchesLost,
    matchesTied: row.matchesTied,
    matchesWon: row.matchesWon,
    participationPct: row.participationPct,
    pointDiff: row.pointDiff,
    pointsAgainst: row.pointsAgainst,
    pointsFor: row.pointsFor,
    previousStep: row.previousStep,
    rank: row.rank,
    sessionsEligible: row.sessionsEligible,
    sessionsPlayed: row.sessionsPlayed,
    stepDelta: row.stepDelta,
    subjectId: row.subjectId,
    subjectType: row.subjectType,
    updatedAt: args.now,
    winPct: row.winPct,
  }));
  return [
    db.delete(leagueStanding).where(eq(leagueStanding.leagueId, args.leagueId)),
    ...chunkedInsertStatements(
      db,
      leagueStanding,
      values,
      LEAGUE_STANDING_INSERT_CHUNK
    ),
  ];
};

/**
 * Recomputes the season standings from completed sessions and replaces the
 * persisted snapshot in one D1 batch.
 */
export const computeAndPersistStandings = async (
  db: Db,
  record: LeagueRecord,
  options: { now?: Date; overrides?: StandingsOverrides } = {}
): Promise<ComputedStanding[]> => {
  const now = options.now ?? new Date();
  const { existing, source } = await loadStandingsSource(
    db,
    record,
    options.overrides
  );
  const rows = computeSeasonStandings(source);
  await db.batch(
    asBatch(
      buildStandingsStatements(db, {
        existing,
        leagueId: record.id,
        now,
        rows,
      })
    )
  );
  return rows;
};

/**
 * Computes tonight's ladder moves for one session. Shared by staffed session
 * end and autonomous week close so both paths use identical pod/step logic.
 */
export const computeSessionLadderMoves = (args: {
  record: LeagueRecord;
  session: SessionRecord;
  source: StandingsSource;
  rows: ComputedStanding[];
}): LadderMove[] => {
  if (args.record.containerType !== "ladder") {
    return [];
  }
  const pods = parsePlanState(args.session.planJson)?.lockedPods ?? [];
  if (pods.length === 0) {
    return [];
  }
  const stepFloor = stepFloorFor(args.source, args.session.divisionId);
  const currentSteps: Record<string, number> = {};
  for (const row of args.rows) {
    if (row.subjectType === "user") {
      currentSteps[row.subjectId] = clampStep(
        row.ladderStep ?? stepFloor,
        stepFloor
      );
    }
  }
  const sessionMatchups: LadderSessionMatchup[] = args.source.matchups
    .filter((matchup) => matchup.sessionId === args.session.id)
    .map((matchup) => ({
      sideAPlayers: matchup.sideAPlayers,
      sideAPoints: matchup.sideAPoints ?? 0,
      sideBPlayers: matchup.sideBPlayers,
      sideBPoints: matchup.sideBPoints ?? 0,
      status: matchup.status,
      winnerSide: matchup.winnerSide,
    }));
  return computeLadderMoves({
    currentSteps,
    pods: pods.map((pod) => ({
      memberUserIds: pod.memberIds,
      podIndex: pod.podIndex,
    })),
    sessionMatchups,
    stepFloor,
  });
};

/** Applies ladder moves to standings rows and re-ranks each division. */
export const applyLadderMovesToStandings = (args: {
  ladderMoves: LadderMove[];
  rows: ComputedStanding[];
  source: StandingsSource;
}): ComputedStanding[] => {
  if (args.ladderMoves.length === 0) {
    return args.rows;
  }
  const moveByUser = new Map(
    args.ladderMoves.map((move) => [move.userId, move])
  );
  return rerank(
    args.rows.map((row) => {
      const move =
        row.subjectType === "user" ? moveByUser.get(row.subjectId) : null;
      return move
        ? {
            ...row,
            ladderStep: move.toStep,
            previousStep: move.fromStep,
            stepDelta: move.delta,
          }
        : row;
    }),
    args.source
  );
};

/**
 * Builds `league_ladder_step_history` insert rows for a session's moves.
 * Pass `includeHeldMoves: false` to omit delta-0 held-pod moves that update
 * standings metadata without a history row.
 */
export const buildLadderHistoryRows = (args: {
  actorUserId: string | null;
  includeHeldMoves?: boolean;
  ladderMoves: LadderMove[];
  leagueId: string;
  now: Date;
  rows: ComputedStanding[];
  sessionDivisionId: string | null;
  sessionId: string;
}): (typeof leagueLadderStepHistory.$inferInsert)[] => {
  const moves =
    args.includeHeldMoves === false
      ? args.ladderMoves.filter(
          (move) => !(move.delta === 0 && move.reason === "hold_incomplete")
        )
      : args.ladderMoves;
  const divisionByUser = new Map(
    args.rows
      .filter((row) => row.subjectType === "user")
      .map((row) => [row.subjectId, row.divisionId])
  );
  return moves.map((move) => ({
    createdAt: args.now,
    createdByUserId: args.actorUserId,
    delta: move.delta,
    divisionId:
      divisionByUser.get(move.userId) ?? args.sessionDivisionId ?? null,
    fromStep: move.fromStep,
    id: createId(),
    leagueId: args.leagueId,
    reason: move.reason,
    sessionId: args.sessionId,
    toStep: move.toStep,
    userId: move.userId,
  }));
};

export type CompleteSessionResult =
  | {
      ok: true;
      session: SessionRecord;
      standings: ComputedStanding[];
      ladderMoves: LadderMove[];
    }
  | {
      ok: false;
      status: 409;
      code: "SESSION_NOT_ACTIVE" | "SESSION_HAS_PENDING_MATCHUPS";
      message: string;
      details: Record<string, unknown>;
    };

/**
 * Ends an active session (spec 3.5 / 5.7): optionally voids pending
 * matchups, persists the standings snapshot and, for ladders, tonight's
 * ladder moves and step history, then completes the session and advances the
 * league week. A status-guarded update claims the session first so concurrent
 * ends can't both write; the remaining writes run in one D1 batch, and a
 * failed batch puts the session back to active.
 */
export const completeLeagueSession = async (
  db: Db,
  args: {
    record: LeagueRecord;
    session: SessionRecord;
    force?: boolean;
    actorUserId: string | null;
    now?: Date;
  }
): Promise<CompleteSessionResult> => {
  const { session } = args;
  const now = args.now ?? new Date();
  if (session.status !== "active") {
    return {
      code: "SESSION_NOT_ACTIVE",
      details: { status: session.status },
      message: "Only an active session can be ended",
      ok: false,
      status: 409,
    };
  }
  const pending = await db
    .select({ id: leagueSessionMatchup.id })
    .from(leagueSessionMatchup)
    .where(
      and(
        eq(leagueSessionMatchup.sessionId, session.id),
        inArray(leagueSessionMatchup.status, PENDING_MATCHUP_STATUSES)
      )
    );
  if (pending.length > 0 && !args.force) {
    return {
      code: "SESSION_HAS_PENDING_MATCHUPS",
      details: { pendingCount: pending.length },
      message: "Finish or void the remaining matchups, or end with force",
      ok: false,
      status: 409,
    };
  }

  // Claim the session first so two concurrent ends can't both persist
  // standings and ladder history.
  const claimed = await db
    .update(leagueSession)
    .set({ status: "completed", updatedAt: now })
    .where(
      and(eq(leagueSession.id, session.id), eq(leagueSession.status, "active"))
    )
    .returning({ id: leagueSession.id });
  if (claimed.length === 0) {
    return {
      code: "SESSION_NOT_ACTIVE",
      details: { status: "completed" },
      message: "Only an active session can be ended",
      ok: false,
      status: 409,
    };
  }
  try {
    return await persistSessionEnd(db, { ...args, now, pending });
  } catch (error) {
    await db
      .update(leagueSession)
      .set({ status: "active", updatedAt: new Date() })
      .where(eq(leagueSession.id, session.id));
    throw error;
  }
};

const persistSessionEnd = async (
  db: Db,
  args: {
    record: LeagueRecord;
    session: SessionRecord;
    actorUserId: string | null;
    now: Date;
    pending: { id: string }[];
  }
): Promise<CompleteSessionResult> => {
  const { record, session, now, pending } = args;

  const { existing, source } = await loadStandingsSource(db, record, {
    sessionStatus: new Map([[session.id, "completed"]]),
    voidMatchupIds: new Set(pending.map((row) => row.id)),
  });
  const computedRows = computeSeasonStandings(source);
  const ladderMoves = computeSessionLadderMoves({
    record,
    rows: computedRows,
    session,
    source,
  });
  const rows = applyLadderMovesToStandings({
    ladderMoves,
    rows: computedRows,
    source,
  });
  const historyRows = buildLadderHistoryRows({
    actorUserId: args.actorUserId,
    ladderMoves,
    leagueId: record.id,
    now,
    rows,
    sessionDivisionId: session.divisionId ?? null,
    sessionId: session.id,
  });

  const otherOpenSessions = source.sessions.filter(
    (row) =>
      row.id !== session.id &&
      (row.status === "scheduled" ||
        row.status === "check_in" ||
        row.status === "active")
  ).length;
  // Only the last week of the season (or a passed season end) closes a league;
  // organizers often schedule one week at a time.
  const seasonFinished =
    session.weekNumber >= record.seasonWeeks ||
    (record.seasonEndAt !== null &&
      record.seasonEndAt.getTime() <= now.getTime());
  const nextLeagueStatus =
    record.status === "active" &&
    record.containerType !== "ladder" &&
    otherOpenSessions === 0 &&
    seasonFinished
      ? "completed"
      : record.status;
  const tokenExpiry =
    session.checkInTokenExpiresAt &&
    session.checkInTokenExpiresAt.getTime() > now.getTime()
      ? now
      : (session.checkInTokenExpiresAt ?? null);

  const statements: unknown[] = [];
  // Void exactly the matchups we counted, chunked under the bind limit
  // (2 params for the SET clause).
  const pendingIds = pending.map((row) => row.id);
  const voidChunk = D1_SAFE_BIND_LIMIT - 2;
  for (let index = 0; index < pendingIds.length; index += voidChunk) {
    statements.push(
      db
        .update(leagueSessionMatchup)
        .set({ status: "void", updatedAt: now })
        .where(
          inArray(
            leagueSessionMatchup.id,
            pendingIds.slice(index, index + voidChunk)
          )
        )
    );
  }
  statements.push(
    ...buildStandingsStatements(db, {
      existing,
      leagueId: record.id,
      now,
      rows,
    }),
    ...chunkedInsertStatements(
      db,
      leagueLadderStepHistory,
      historyRows,
      LADDER_HISTORY_INSERT_CHUNK
    ),
    db
      .update(league)
      .set({
        currentWeek: sql`max(${league.currentWeek}, ${session.weekNumber})`,
        status: nextLeagueStatus,
        updatedAt: now,
      })
      .where(eq(league.id, record.id)),
    db
      .update(leagueSession)
      .set({
        checkInTokenExpiresAt: tokenExpiry,
        endedAt: now,
        status: "completed",
        updatedAt: now,
      })
      .where(eq(leagueSession.id, session.id))
      .returning()
  );
  const results = (await db.batch(asBatch(statements))) as unknown[];
  const [updated] = results.at(-1) as SessionRecord[];
  return {
    ladderMoves,
    ok: true,
    session: updated ?? { ...session, endedAt: now, status: "completed" },
    standings: rows,
  };
};
