import type { createDb } from "@rallycaststv/db";
import { notification } from "@rallycaststv/db/schema/domain";
import {
  league,
  leagueCheckIn,
  leagueDivision,
  leagueLadderStepHistory,
  leaguePayment,
  leagueRosterMember,
  leagueSession,
  leagueSessionMatchup,
  leagueSessionMatchupPlayer,
  leagueStanding,
  leagueTeam,
} from "@rallycaststv/db/schema/leagues";
import { and, eq, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import {
  enqueueEventActivity,
  LEAGUE_START_BLOCKED_TITLE,
} from "../event-activity";
import type { EventActivityMessage } from "../event-activity";
import { createId } from "../ids";
import { selectEligibleParticipants } from "./check-in";
import {
  LADDER_HISTORY_INSERT_CHUNK,
  LEAGUE_STANDING_INSERT_CHUNK,
  SESSION_MATCHUP_INSERT_CHUNK,
  SESSION_MATCHUP_PLAYER_INSERT_CHUNK,
} from "./chunks";
import { generateRound } from "./generators";
import {
  LADDER_DEFAULT_SORT,
  LEAGUE_DEFAULT_SORT,
  legacyFormatToModern,
  minimumEntrants,
  PRESETS,
} from "./presets";
import { groupRosterByTeam, resolveTeamSide } from "./roster";
import { computeLadderMoves, computeSeasonStandings } from "./standings";
import type {
  ComputedStanding,
  LadderSessionMatchup,
  StandingsMatchup,
  StandingsSource,
  StandingsSubject,
} from "./standings";
import {
  getZonedDateTimeParts,
  resolveTimeZone,
  zonedWallClockToUtcMs,
} from "./time-zone";
import type {
  CheckInStatus,
  GeneratedMatchup,
  MatchupStatus,
  MatchupType,
  Participant,
  ResolvedTeam,
  SessionFormat,
  SessionPlanState,
  SessionStatus,
  StandingSortKey,
} from "./types";

type Db = ReturnType<typeof createDb>;

const DAY_MS = 86_400_000;
/** Stage 2 (due soon) fires this long before due_at. */
export const REMINDER_DUE_SOON_MS = 48 * 60 * 60 * 1000;
/** Stage 3 (overdue / last call) fires this long before due_at. */
export const REMINDER_OVERDUE_MS = 2 * 60 * 60 * 1000;
/** Checkout holds are released after this grace window. */
export const CHECKOUT_HOLD_GRACE_MS = 35 * 60 * 1000;
/** Maximum catch-up actions performed in one coordinator wake. */
export const MAX_AUTONOMOUS_STEPS = 3;
/** D1-safe id chunk for reminder CAS updates. */
export const REMINDER_UPDATE_CHUNK = 80;
/** Candidate cap per reminder pass. */
export const REMINDER_CANDIDATE_LIMIT = 200;
/** Matchups grouped per week-ready queue message so each fan-out stays bounded. */
export const WEEK_READY_MATCHUPS_PER_MESSAGE = 10;

type LeagueStatus =
  | "active"
  | "cancelled"
  | "completed"
  | "drafting"
  | "playoffs"
  | "recruiting";

export type AutonomousStep =
  | "start"
  | "open_week"
  | "close_week"
  | "complete"
  | "none";

export interface AutonomousLeagueScheduleConfig {
  dayOfWeek: number | null;
  id: string;
  matchWindowDays: number;
  startTime: string | null;
  startedAt: number | null;
  timeZone: string | null;
}

export interface AutonomousSessionState {
  dueAt: number | null;
  id: string;
  scheduledAt: number;
  sessionNumber: number;
  status: SessionStatus;
  weekNumber: number;
}

export interface AutonomousMatchupState {
  dueAt: number | null;
  id: string;
  reminderStage: number;
  sessionId: string;
  status: MatchupStatus | "disputed";
}

export interface AutonomousPaymentState {
  createdAt: number | null;
  expiresAt: number | null;
  id: string;
}

export interface AutonomousLeagueState {
  bestOf: 1 | 3 | 5;
  currentWeek: number;
  dayOfWeek: number | null;
  eligibleRosterCount: number;
  id: string;
  ladderStepFloor: number;
  matchWindowDays: number;
  matchupType: MatchupType;
  matchups: AutonomousMatchupState[];
  maxUnits: number;
  operationMode: "autonomous" | "staffed";
  pendingPayments: AutonomousPaymentState[];
  pointTarget: number;
  poolSize: number;
  roundsPerNight: number;
  seasonStartAt: number | null;
  seasonWeeks: number;
  sessions: AutonomousSessionState[];
  sessionFormat: SessionFormat;
  startTime: string | null;
  startTrigger: "manual" | "on_full" | "scheduled";
  startedAt: number | null;
  status: LeagueStatus;
  timeZone: string | null;
  winBy: number;
}

export interface AutonomousLeagueEnv {
  EVENT_ACTIVITY_QUEUE?: Queue<EventActivityMessage>;
}

export interface AdvanceAutonomousLeagueResult {
  enqueued: number;
  steps: AutonomousStep[];
}

export interface LeagueReminderEvent {
  matchupId: string;
  stage: 2 | 3;
}

const TIME_PATTERN = /^(?<hours>[01]\d|2[0-3]):(?<minutes>[0-5]\d)$/u;

const isTerminal = (status: LeagueStatus) =>
  status === "completed" || status === "cancelled";

const toMillis = (value: Date | number | null | undefined): number | null => {
  if (value === null || value === undefined) {
    return null;
  }
  return value instanceof Date ? value.getTime() : value;
};

const chunkRows = <T>(rows: readonly T[], size: number): T[][] => {
  const chunks: T[][] = [];
  for (let index = 0; index < rows.length; index += size) {
    chunks.push(rows.slice(index, index + size));
  }
  return chunks;
};

const parseStartTime = (
  value: string | null | undefined
): { hour: number; minute: number } | null => {
  if (!value) {
    return null;
  }
  const match = TIME_PATTERN.exec(value);
  if (!match) {
    return null;
  }
  return {
    hour: Number(match.groups?.hours),
    minute: Number(match.groups?.minutes),
  };
};

const addCivilDays = (
  date: { day: number; month: number; year: number },
  days: number
) => {
  const civil = new Date(Date.UTC(date.year, date.month - 1, date.day));
  civil.setUTCDate(civil.getUTCDate() + days);
  return {
    day: civil.getUTCDate(),
    month: civil.getUTCMonth() + 1,
    year: civil.getUTCFullYear(),
  };
};

const computeNextSnappedWeekStart = (args: {
  dayOfWeek: number | null;
  days: number;
  previousStartMs: number;
  startTime: string | null;
  timeZone: null | string;
}): number => {
  if (args.dayOfWeek === null && args.startTime === null) {
    return args.previousStartMs + args.days * DAY_MS;
  }
  const timeZone = resolveTimeZone(args.timeZone);
  const previousParts = getZonedDateTimeParts(args.previousStartMs, timeZone);
  let civilDate = addCivilDays(
    {
      day: previousParts.day,
      month: previousParts.month,
      year: previousParts.year,
    },
    args.days
  );
  if (args.dayOfWeek !== null) {
    const weekday = new Date(
      Date.UTC(civilDate.year, civilDate.month - 1, civilDate.day)
    ).getUTCDay();
    const shift = (((args.dayOfWeek - weekday) % 7) + 7) % 7;
    civilDate = addCivilDays(civilDate, shift);
  }
  const parsedTime = parseStartTime(args.startTime);
  const hour = parsedTime ? parsedTime.hour : previousParts.hour;
  const minute = parsedTime ? parsedTime.minute : previousParts.minute;
  const second = parsedTime ? 0 : previousParts.second;
  const millisecond = parsedTime
    ? 0
    : ((args.previousStartMs % 1000) + 1000) % 1000;

  const toUtc = (date: { day: number; month: number; year: number }) =>
    zonedWallClockToUtcMs(
      {
        day: date.day,
        hour,
        millisecond,
        minute,
        month: date.month,
        second,
        year: date.year,
      },
      timeZone
    );

  let candidate = toUtc(civilDate);
  if (candidate <= args.previousStartMs) {
    candidate = toUtc(addCivilDays(civilDate, args.dayOfWeek === null ? 1 : 7));
  }
  return candidate;
};

/**
 * Start (UTC ms) of week `weekNumber` (1-based) for a league. Week 1 opens at
 * `started_at`; later weeks advance by `matchWindowDays` civil days and snap to
 * the configured local day/time preserve wall-clock time across DST.
 */
export const computeWeekWindowStart = (
  state: AutonomousLeagueScheduleConfig,
  weekNumber: number
): number | null => {
  if (!Number.isInteger(weekNumber) || weekNumber < 1) {
    return null;
  }
  if (state.startedAt === null) {
    return null;
  }
  // Week 1 opens the moment the league starts. Later weeks advance by the
  // match window and, when configured, snap to the league's local slot.
  let current = state.startedAt;
  for (let week = 2; week <= weekNumber; week += 1) {
    current = computeNextSnappedWeekStart({
      dayOfWeek: state.dayOfWeek,
      days: state.matchWindowDays,
      previousStartMs: current,
      startTime: state.startTime,
      timeZone: state.timeZone,
    });
  }
  return current;
};

const sessionDueAt = (
  state: AutonomousLeagueState,
  session: AutonomousSessionState
): number => {
  const dueAts = state.matchups
    .filter((matchup) => matchup.sessionId === session.id)
    .map((matchup) => matchup.dueAt)
    .filter((dueAt): dueAt is number => dueAt !== null);
  return dueAts.length > 0
    ? Math.max(...dueAts)
    : (session.dueAt ?? session.scheduledAt + state.matchWindowDays * DAY_MS);
};

/**
 * Pure decision for the next autonomous action. Ordered so a league starting
 * or closing a week catches up deterministically one step at a time.
 */
const planRecruitingStep = (
  state: AutonomousLeagueState,
  now: number
): AutonomousStep => {
  if (state.startTrigger === "on_full") {
    return state.eligibleRosterCount >= state.maxUnits ? "start" : "none";
  }
  if (state.startTrigger !== "scheduled") {
    return "none";
  }
  if (state.seasonStartAt === null || now < state.seasonStartAt) {
    return "none";
  }
  return state.eligibleRosterCount >= minimumEntrants(state.matchupType)
    ? "start"
    : "none";
};

const activeSessionReadyToClose = (
  state: AutonomousLeagueState,
  activeSession: AutonomousSessionState,
  now: number
): boolean => {
  const matchups = state.matchups.filter(
    (matchup) => matchup.sessionId === activeSession.id
  );
  const dueAt = sessionDueAt(state, activeSession);
  // Void matchups (skip-a-week, manager void) don't complete a week early:
  // a skipped player can still undo until due_at while the week stays open.
  const unresolved = matchups.some(
    (matchup) =>
      matchup.status === "scheduled" ||
      matchup.status === "in_progress" ||
      matchup.status === "void"
  );
  return (
    now >= dueAt ||
    (matchups.length > 0 && !unresolved && now >= activeSession.scheduledAt)
  );
};

export const planAutonomousStep = (
  state: AutonomousLeagueState,
  now: number
): AutonomousStep => {
  if (state.operationMode !== "autonomous" || isTerminal(state.status)) {
    return "none";
  }
  if (state.status === "recruiting") {
    return planRecruitingStep(state, now);
  }
  if (state.status !== "active") {
    return "none";
  }

  const finalWeek = Math.max(1, state.seasonWeeks);
  if (state.currentWeek >= finalWeek) {
    const finalSession = state.sessions.find(
      (session) =>
        session.sessionNumber === finalWeek || session.weekNumber === finalWeek
    );
    if (finalSession?.status === "completed") {
      return "complete";
    }
  }

  const [activeSession] = state.sessions
    .filter((session) => session.status === "active")
    .toSorted((left, right) => left.sessionNumber - right.sessionNumber);
  if (activeSession && activeSessionReadyToClose(state, activeSession, now)) {
    return "close_week";
  }

  const hasUnfinishedSession = state.sessions.some(
    (session) => session.status === "active" || session.status === "check_in"
  );
  const nextWeek = state.currentWeek + 1;
  if (
    !hasUnfinishedSession &&
    nextWeek <= finalWeek &&
    !state.sessions.some((session) => session.sessionNumber === nextWeek)
  ) {
    const windowStart = computeWeekWindowStart(state, nextWeek);
    if (windowStart !== null && now >= windowStart) {
      return "open_week";
    }
  }
  return "none";
};

/** Scheduled start reached with too few entrants: notify org admins once. */
export const shouldNotifyStartBlocked = (
  state: AutonomousLeagueState,
  now: number
): boolean =>
  state.operationMode === "autonomous" &&
  state.status === "recruiting" &&
  state.startTrigger === "scheduled" &&
  state.seasonStartAt !== null &&
  now >= state.seasonStartAt &&
  state.eligibleRosterCount < minimumEntrants(state.matchupType);

/**
 * Earliest future deadline for one league, or null when there is no pending
 * alarm (terminal, staffed, or waiting only on an external event like a join).
 */
export const computeNextLeagueAlarmAt = (
  state: AutonomousLeagueState,
  now: number
): number | null => {
  if (state.operationMode !== "autonomous" || isTerminal(state.status)) {
    return null;
  }
  let earliest: number | null = null;
  const consider = (candidate: number | null | undefined) => {
    if (
      typeof candidate !== "number" ||
      !Number.isFinite(candidate) ||
      candidate <= now
    ) {
      return;
    }
    if (earliest === null || candidate < earliest) {
      earliest = candidate;
    }
  };

  if (state.status === "recruiting" && state.startTrigger === "scheduled") {
    consider(state.seasonStartAt);
  }

  if (state.status === "active") {
    const nextWeek = state.currentWeek + 1;
    if (
      nextWeek <= Math.max(1, state.seasonWeeks) &&
      !state.sessions.some((session) => session.sessionNumber === nextWeek)
    ) {
      consider(computeWeekWindowStart(state, nextWeek));
    }
  }

  const activeSessionIds = new Set(
    state.sessions
      .filter((session) => session.status === "active")
      .map((session) => session.id)
  );
  for (const matchup of state.matchups) {
    if (matchup.dueAt === null) {
      continue;
    }
    if (matchup.status === "void") {
      // A skipped/void matchup holds its active week open until due_at so the
      // skip can be undone; wake the coordinator at that deadline.
      if (activeSessionIds.has(matchup.sessionId)) {
        consider(matchup.dueAt);
      }
      continue;
    }
    if (matchup.status !== "scheduled" && matchup.status !== "in_progress") {
      continue;
    }
    if (matchup.reminderStage < 2) {
      consider(matchup.dueAt - REMINDER_DUE_SOON_MS);
    }
    if (matchup.reminderStage < 3) {
      consider(matchup.dueAt - REMINDER_OVERDUE_MS);
    }
    consider(matchup.dueAt);
  }

  for (const payment of state.pendingPayments) {
    // Holds release after the 35-minute grace window measured from checkout
    // creation; fall back to Stripe's expires_at when created_at is unknown.
    const holdDeadline =
      payment.createdAt === null
        ? payment.expiresAt
        : payment.createdAt + CHECKOUT_HOLD_GRACE_MS;
    consider(holdDeadline);
  }

  return earliest;
};

const resolveSessionFormatLocal = (record: {
  format: string;
  sessionFormat: SessionFormat | null;
}): SessionFormat =>
  record.sessionFormat ?? legacyFormatToModern(record.format).sessionFormat;

const SORT_KEYS: StandingSortKey[] = [
  "win_pct",
  "avg_point_diff",
  "sessions_played",
  "points_for",
  "ladder_step",
  "last_played_at",
  "name",
];

const parseStandingsSortLocal = (
  raw: string | null,
  containerType: "ladder" | "league"
): StandingSortKey[] => {
  const fallback =
    containerType === "ladder" ? LADDER_DEFAULT_SORT : LEAGUE_DEFAULT_SORT;
  if (!raw) {
    return [...fallback];
  }
  const parsed = raw
    .split(",")
    .map((value) => value.trim())
    .filter((value): value is StandingSortKey =>
      (SORT_KEYS as string[]).includes(value)
    );
  return parsed.length > 0 ? parsed : [...fallback];
};

/** Loads the complete state snapshot used by the pure planner and alarm. */
export const loadAutonomousLeagueState = async (
  db: Db,
  leagueId: string
): Promise<AutonomousLeagueState | null> => {
  const [record] = await db
    .select()
    .from(league)
    .where(eq(league.id, leagueId))
    .limit(1);
  if (!record) {
    return null;
  }

  const [rosterRows, sessionRows, matchupRows, paymentRows] = await Promise.all(
    [
      db
        .select({
          paymentStatus: leagueRosterMember.paymentStatus,
          userId: leagueRosterMember.userId,
        })
        .from(leagueRosterMember)
        .where(
          and(
            eq(leagueRosterMember.leagueId, leagueId),
            eq(leagueRosterMember.active, true)
          )
        ),
      db
        .select({
          divisionId: leagueSession.divisionId,
          endedAt: leagueSession.endedAt,
          id: leagueSession.id,
          scheduledAt: leagueSession.scheduledAt,
          sessionNumber: leagueSession.sessionNumber,
          status: leagueSession.status,
          weekNumber: leagueSession.weekNumber,
        })
        .from(leagueSession)
        .where(eq(leagueSession.leagueId, leagueId)),
      db
        .select({
          dueAt: leagueSessionMatchup.dueAt,
          id: leagueSessionMatchup.id,
          reminderStage: leagueSessionMatchup.reminderStage,
          sessionId: leagueSessionMatchup.sessionId,
          status: leagueSessionMatchup.status,
        })
        .from(leagueSessionMatchup)
        .where(eq(leagueSessionMatchup.leagueId, leagueId)),
      db
        .select({
          createdAt: leaguePayment.createdAt,
          expiresAt: leaguePayment.expiresAt,
          id: leaguePayment.id,
        })
        .from(leaguePayment)
        .where(
          and(
            eq(leaguePayment.leagueId, leagueId),
            eq(leaguePayment.status, "pending")
          )
        ),
    ]
  );

  const eligibleRosterCount = rosterRows.filter(
    (row) => row.paymentStatus === "free" || row.paymentStatus === "paid"
  ).length;

  const sessions: AutonomousSessionState[] = sessionRows.map((session) => ({
    // A session's effective deadline is resolved by the planner from its
    // matchups; keep the window end as a fallback here.
    dueAt:
      toMillis(session.endedAt) ??
      session.scheduledAt.getTime() + record.matchWindowDays * DAY_MS,
    id: session.id,
    scheduledAt: session.scheduledAt.getTime(),
    sessionNumber: session.sessionNumber,
    status: session.status,
    weekNumber: session.weekNumber,
  }));

  return {
    bestOf: record.bestOf as 1 | 3 | 5,
    currentWeek: record.currentWeek,
    dayOfWeek: record.dayOfWeek ?? null,
    eligibleRosterCount,
    id: record.id,
    ladderStepFloor: record.ladderStepFloor,
    matchWindowDays: record.matchWindowDays,
    matchupType: record.matchupType,
    matchups: matchupRows.map((matchup) => ({
      dueAt: toMillis(matchup.dueAt),
      id: matchup.id,
      reminderStage: matchup.reminderStage,
      sessionId: matchup.sessionId,
      status: matchup.status as MatchupStatus | "disputed",
    })),
    maxUnits: record.maxUnits,
    operationMode: record.operationMode,
    pendingPayments: paymentRows.map((payment) => ({
      createdAt: toMillis(payment.createdAt),
      expiresAt: toMillis(payment.expiresAt),
      id: payment.id,
    })),
    pointTarget: record.pointTarget,
    poolSize: record.poolSize,
    roundsPerNight: record.roundsPerNight,
    seasonStartAt: toMillis(record.seasonStartAt),
    seasonWeeks: record.seasonWeeks,
    sessionFormat: resolveSessionFormatLocal(record),
    sessions,
    startTime: record.startTime ?? null,
    startTrigger: record.startTrigger,
    startedAt: toMillis(record.startedAt),
    status: record.status,
    timeZone: record.timeZone ?? null,
    winBy: record.winBy,
  };
};

const enqueueLeagueMessage = async (
  env: AutonomousLeagueEnv,
  message: EventActivityMessage
): Promise<number> => {
  try {
    await enqueueEventActivity(env.EVENT_ACTIVITY_QUEUE, message);
    return env.EVENT_ACTIVITY_QUEUE ? 1 : 0;
  } catch (error) {
    console.error("Failed to enqueue league activity:", error);
    return 0;
  }
};

const isUniqueConstraintError = (error: unknown): boolean => {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current !== null; depth += 1) {
    let message = "";
    if (current instanceof Error) {
      ({ message } = current);
    } else if (typeof current === "string") {
      message = current;
    }
    if (
      /UNIQUE constraint failed/iu.test(message) ||
      /SQLITE_CONSTRAINT_UNIQUE/iu.test(message)
    ) {
      return true;
    }
    if (typeof current === "object" && "cause" in current) {
      current = (current as { cause?: unknown }).cause;
    } else {
      break;
    }
  }
  return false;
};

const notifyStartBlocked = async (
  db: Db,
  state: AutonomousLeagueState,
  env: AutonomousLeagueEnv,
  nowMs: number
): Promise<number> => {
  if (!shouldNotifyStartBlocked(state, nowMs)) {
    return 0;
  }
  const [existing] = await db
    .select({ id: notification.id })
    .from(notification)
    .where(
      and(
        eq(notification.entityType, "league"),
        eq(notification.entityId, state.id),
        eq(notification.title, LEAGUE_START_BLOCKED_TITLE)
      )
    )
    .limit(1);
  if (existing) {
    return 0;
  }
  return enqueueLeagueMessage(env, {
    leagueId: state.id,
    type: "league.start.blocked",
  });
};

const performStart = async (
  db: Db,
  state: AutonomousLeagueState,
  nowDate: Date
): Promise<boolean> => {
  const [updated] = await db
    .update(league)
    .set({
      startedAt: nowDate,
      status: "active",
      updatedAt: nowDate,
    })
    .where(
      and(
        eq(league.id, state.id),
        eq(league.operationMode, "autonomous"),
        eq(league.status, "recruiting")
      )
    )
    .returning({ id: league.id });
  return Boolean(updated);
};

const loadGenerationInputs = async (db: Db, leagueId: string) => {
  const [rosterRows, teamRows, standingRows] = await Promise.all([
    db
      .select()
      .from(leagueRosterMember)
      .where(
        and(
          eq(leagueRosterMember.leagueId, leagueId),
          eq(leagueRosterMember.active, true)
        )
      ),
    db
      .select()
      .from(leagueTeam)
      .where(
        and(eq(leagueTeam.leagueId, leagueId), eq(leagueTeam.active, true))
      ),
    db
      .select({
        ladderStep: leagueStanding.ladderStep,
        rank: leagueStanding.rank,
        subjectId: leagueStanding.subjectId,
        subjectType: leagueStanding.subjectType,
      })
      .from(leagueStanding)
      .where(eq(leagueStanding.leagueId, leagueId)),
  ]);
  return {
    rosterRows: rosterRows.filter((row) => row.paymentStatus !== "pending"),
    standingRows,
    teamRows,
  };
};

interface PendingMatchupRow {
  generated: GeneratedMatchup;
}

interface GeneratedWeek {
  matchups: PendingMatchupRow[];
  planState: SessionPlanState | null;
  roundsRun: number;
}

const generateWeekMatchups = async (
  db: Db,
  state: AutonomousLeagueState,
  sessionId: string,
  weekNumber: number
): Promise<GeneratedWeek> => {
  const isTeamFormat = PRESETS[state.sessionFormat].requiresTeams;
  const { rosterRows, standingRows, teamRows } = await loadGenerationInputs(
    db,
    state.id
  );
  // Week-open generation runs before the session row exists, so pre-booked
  // withdrawals cannot exist here; skips happen once the week is open and are
  // recorded as `withdrawn` check-ins by the skip endpoint (and excluded from
  // standings participation).

  let participants: Participant[] = [];
  const resolvedTeams: ResolvedTeam[] = [];

  if (isTeamFormat) {
    const groups = groupRosterByTeam(
      rosterRows.map((row) => ({
        active: row.active,
        displayName: row.displayName,
        rating: row.rating ?? null,
        squadLine: row.squadLine,
        subForUserId: row.subForUserId ?? null,
        teamId: row.teamId ?? null,
        userId: row.userId,
      }))
    );
    const standingById = new Map(
      standingRows
        .filter((row) => row.subjectType === "team")
        .map((row) => [row.subjectId, row])
    );
    const requiredPlayers = state.matchupType === "singles" ? 1 : 2;
    for (const team of teamRows) {
      const group = groups.get(team.id) ?? { starters: [], subs: [] };
      const side = resolveTeamSide({
        available: () => true,
        requiredPlayers,
        starters: group.starters,
        subs: group.subs,
        teamId: team.id,
        teamName: team.name,
      });
      if (!side.ok) {
        continue;
      }
      const standing = standingById.get(team.id);
      resolvedTeams.push({
        name: team.name,
        rating: team.skill ?? null,
        seedRank: standing?.rank ?? null,
        slots: side.value,
        teamId: team.id,
      });
    }
  } else {
    const teamNameById = new Map(teamRows.map((team) => [team.id, team.name]));
    const standingByUser = new Map(
      standingRows
        .filter((row) => row.subjectType === "user")
        .map((row) => [
          row.subjectId,
          {
            ladderStep: row.ladderStep ?? null,
            standingRank: row.rank,
          },
        ])
    );
    const selected = selectEligibleParticipants({
      checkInMode: false,
      checkIns: [],
      matchupType: state.matchupType,
      minimum: minimumEntrants(state.matchupType),
      roster: rosterRows.map((row) => ({
        active: row.active,
        displayName: row.displayName,
        divisionId: row.divisionId ?? null,
        rating: row.rating ?? null,
        teamId: row.teamId ?? null,
        teamName: row.teamId ? (teamNameById.get(row.teamId) ?? null) : null,
        userId: row.userId,
      })),
      roundNumber: 1,
      snapshot: standingByUser,
    });
    if (!selected.ok) {
      return { matchups: [], planState: null, roundsRun: 0 };
    }
    participants = selected.value;
  }

  const matchups: PendingMatchupRow[] = [];
  let planState: SessionPlanState | null = null;
  let roundsRun = 0;
  for (
    let roundNumber = 1;
    roundNumber <= state.roundsPerNight;
    roundNumber += 1
  ) {
    const generated = generateRound({
      ladderStepFloor: state.ladderStepFloor,
      league: {
        courtLabels: [],
        id: state.id,
        matchupType: state.matchupType,
        maxUnits: state.maxUnits,
        poolSize: state.poolSize,
        roundsPerNight: state.roundsPerNight,
        sessionFormat: state.sessionFormat,
      },
      participants: isTeamFormat ? [] : participants,
      previousState: planState,
      roundNumber,
      seed: sessionId,
      sessionNumber: weekNumber,
      ...(isTeamFormat ? { teams: resolvedTeams } : {}),
    });
    if (!generated.ok) {
      if (
        generated.code === "ROUNDS_EXHAUSTED" ||
        generated.code === "NOT_ENOUGH_PLAYERS" ||
        generated.code === "NOT_ENOUGH_CHECKED_IN" ||
        generated.code === "NOT_ENOUGH_ELIGIBLE"
      ) {
        break;
      }
      console.error("Autonomous league round generation failed:", generated);
      break;
    }
    const { matchups: generatedMatchups, planState: nextPlanState } =
      generated.value;
    for (const matchup of generatedMatchups) {
      matchups.push({ generated: matchup });
    }
    planState = nextPlanState;
    roundsRun += 1;
  }
  return { matchups, planState, roundsRun };
};

interface OpenWeekPayload {
  matchupIds: string[];
  matchupRows: (typeof leagueSessionMatchup.$inferInsert)[];
  playerRows: (typeof leagueSessionMatchupPlayer.$inferInsert)[];
  sessionRow: typeof leagueSession.$inferInsert;
}

const buildOpenWeekPayload = (args: {
  dueAtMs: number;
  generated: Awaited<ReturnType<typeof generateWeekMatchups>>;
  nowDate: Date;
  sessionId: string;
  state: AutonomousLeagueState;
  weekNumber: number;
  windowStart: number;
}): OpenWeekPayload => {
  const { dueAtMs, generated, nowDate, sessionId, state, weekNumber } = args;
  const noMatchups = generated.matchups.length === 0;
  const sessionRow: typeof leagueSession.$inferInsert = {
    checkInOpensAt: null,
    checkInToken: null,
    checkInTokenExpiresAt: null,
    checkedInCount: 0,
    courtLabelsJson: null,
    createdAt: nowDate,
    currentRound: 0,
    divisionId: null,
    endedAt: noMatchups ? nowDate : null,
    id: sessionId,
    leagueId: state.id,
    planJson: noMatchups ? null : JSON.stringify(generated.planState),
    roundCount: noMatchups ? 0 : generated.roundsRun,
    scheduledAt: new Date(args.windowStart),
    sessionFormat: state.sessionFormat,
    sessionNumber: weekNumber,
    startedAt: noMatchups ? null : nowDate,
    status: noMatchups ? "completed" : "active",
    title: `Week ${weekNumber}`,
    updatedAt: nowDate,
    weekNumber,
  };

  const matchupRows: OpenWeekPayload["matchupRows"] = [];
  const playerRows: OpenWeekPayload["playerRows"] = [];
  const matchupIds: string[] = [];

  for (const { generated: generatedMatchup } of generated.matchups) {
    const matchupId = createId();
    matchupIds.push(matchupId);
    const sideATeamId =
      generatedMatchup.sideA.find((slot) => slot.teamId)?.teamId ?? null;
    const sideBTeamId =
      generatedMatchup.sideB.find((slot) => slot.teamId)?.teamId ?? null;
    matchupRows.push({
      bestOf: state.bestOf,
      castingJobId: null,
      completedAt: null,
      courtLabel: null,
      createdAt: nowDate,
      disputeReason: null,
      disputedByUserId: null,
      divisionId: null,
      dueAt: new Date(dueAtMs),
      gamesJson: null,
      id: matchupId,
      leagueId: state.id,
      matchupType: generatedMatchup.matchupType,
      pointTarget: state.pointTarget,
      poolLabel: generatedMatchup.poolLabel ?? null,
      reminderSentAt: null,
      reminderStage: 0,
      reportedAt: null,
      reportedByUserId: null,
      roundNumber: generatedMatchup.roundNumber,
      scheduledByUserId: null,
      scheduledFor: null,
      scoredByUserId: null,
      sessionId,
      sideALabel: generatedMatchup.sideALabel,
      sideAScore: null,
      sideATeamId,
      sideBLabel: generatedMatchup.sideBLabel,
      sideBScore: null,
      sideBTeamId,
      startedAt: null,
      status: "scheduled",
      updatedAt: nowDate,
      videoAssetId: null,
      winBy: state.winBy,
      winnerSide: null,
    });
    for (const [side, slots] of [
      ["a", generatedMatchup.sideA],
      ["b", generatedMatchup.sideB],
    ] as const) {
      for (const [slotIndex, slot] of slots.entries()) {
        playerRows.push({
          createdAt: nowDate,
          id: createId(),
          isSub: slot.isSub ?? false,
          matchupId,
          side,
          slot: slotIndex,
          subForUserId: slot.subForUserId ?? null,
          teamId: slot.teamId ?? null,
          userId: slot.userId,
        });
      }
    }
  }

  return { matchupIds, matchupRows, playerRows, sessionRow };
};

const commitOpenWeekBatch = async (
  db: Db,
  state: AutonomousLeagueState,
  payload: OpenWeekPayload,
  weekNumber: number,
  nowDate: Date
): Promise<boolean> => {
  const statements: BatchItem<"sqlite">[] = [
    db
      .insert(leagueSession)
      .values(payload.sessionRow) as unknown as BatchItem<"sqlite">,
  ];
  for (const chunk of chunkRows(
    payload.matchupRows,
    SESSION_MATCHUP_INSERT_CHUNK
  )) {
    statements.push(
      db
        .insert(leagueSessionMatchup)
        .values(chunk) as unknown as BatchItem<"sqlite">
    );
  }
  for (const chunk of chunkRows(
    payload.playerRows,
    SESSION_MATCHUP_PLAYER_INSERT_CHUNK
  )) {
    statements.push(
      db
        .insert(leagueSessionMatchupPlayer)
        .values(chunk) as unknown as BatchItem<"sqlite">
    );
  }
  statements.push(
    db
      .update(league)
      .set({ currentWeek: weekNumber, updatedAt: nowDate })
      .where(
        and(eq(league.id, state.id), eq(league.operationMode, "autonomous"))
      ) as unknown as BatchItem<"sqlite">
  );

  try {
    await db.batch(
      statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]
    );
    return true;
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return false;
    }
    throw error;
  }
};

const markMatchupsReady = async (
  db: Db,
  matchupIds: string[],
  nowDate: Date
): Promise<string[]> => {
  const notifiedIds: string[] = [];
  for (const chunk of chunkRows(matchupIds, REMINDER_UPDATE_CHUNK)) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- CAS chunks keep D1 binds under 90
    const updated = await db
      .update(leagueSessionMatchup)
      .set({
        reminderSentAt: nowDate,
        reminderStage: 1,
        updatedAt: nowDate,
      })
      .where(
        and(
          inArray(leagueSessionMatchup.id, chunk),
          lt(leagueSessionMatchup.reminderStage, 1)
        )
      )
      .returning({ id: leagueSessionMatchup.id });
    for (const row of updated) {
      notifiedIds.push(row.id);
    }
  }
  return notifiedIds;
};

const performOpenWeek = async (
  db: Db,
  state: AutonomousLeagueState,
  env: AutonomousLeagueEnv,
  nowMs: number,
  nowDate: Date
): Promise<{ enqueued: number; opened: boolean }> => {
  const weekNumber = state.currentWeek + 1;
  const windowStart = computeWeekWindowStart(state, weekNumber) ?? nowMs;
  const sessionId = createId();
  const generated = await generateWeekMatchups(
    db,
    state,
    sessionId,
    weekNumber
  );
  const payload = buildOpenWeekPayload({
    dueAtMs: windowStart + state.matchWindowDays * DAY_MS,
    generated,
    nowDate,
    sessionId,
    state,
    weekNumber,
    windowStart,
  });
  const opened = await commitOpenWeekBatch(
    db,
    state,
    payload,
    weekNumber,
    nowDate
  );
  if (!opened) {
    return { enqueued: 0, opened: false };
  }

  if (generated.matchups.length === 0) {
    const enqueued = await enqueueLeagueMessage(env, {
      leagueId: state.id,
      matchupIds: [],
      reason: "not_enough_players",
      sessionId,
      sessionNumber: weekNumber,
      type: "league.week.ready",
      weekNumber,
    });
    return { enqueued, opened: true };
  }

  const notifiedIds = await markMatchupsReady(db, payload.matchupIds, nowDate);
  let enqueued = 0;
  for (const chunk of chunkRows(notifiedIds, WEEK_READY_MATCHUPS_PER_MESSAGE)) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- chunks bound per-message notification fan-out
    enqueued += await enqueueLeagueMessage(env, {
      leagueId: state.id,
      matchupIds: chunk,
      sessionId,
      sessionNumber: weekNumber,
      type: "league.week.ready",
      weekNumber,
    });
  }
  return { enqueued, opened: true };
};

const performCloseWeek = async (
  db: Db,
  state: AutonomousLeagueState,
  nowMs: number
): Promise<boolean> => {
  const [activeSession] = state.sessions
    .filter((session) => session.status === "active")
    .toSorted((left, right) => left.sessionNumber - right.sessionNumber);
  if (!activeSession) {
    return false;
  }
  const nowDate = new Date(nowMs);
  await db
    .update(leagueSessionMatchup)
    .set({ status: "void", updatedAt: nowDate })
    .where(
      and(
        eq(leagueSessionMatchup.sessionId, activeSession.id),
        inArray(leagueSessionMatchup.status, ["scheduled", "in_progress"])
      )
    );
  return completeAutonomousSession(db, state.id, activeSession.id, nowMs);
};

const performCompleteSeason = async (
  db: Db,
  state: AutonomousLeagueState,
  env: AutonomousLeagueEnv,
  nowDate: Date
): Promise<{ completed: boolean; enqueued: number }> => {
  const [updated] = await db
    .update(league)
    .set({ status: "completed", updatedAt: nowDate })
    .where(
      and(
        eq(league.id, state.id),
        eq(league.operationMode, "autonomous"),
        eq(league.status, "active")
      )
    )
    .returning({ id: league.id });
  if (!updated) {
    return { completed: false, enqueued: 0 };
  }
  const enqueued = await enqueueLeagueMessage(env, {
    leagueId: state.id,
    type: "league.season.completed",
  });
  return { completed: true, enqueued };
};

/**
 * Runs the autonomous state machine for one league up to MAX_AUTONOMOUS_STEPS
 * catch-up steps. Every write is guarded so concurrent callers are safe.
 */
export const advanceAutonomousLeague = async (
  db: Db,
  env: AutonomousLeagueEnv,
  leagueId: string,
  now: Date | number
): Promise<AdvanceAutonomousLeagueResult> => {
  const nowMs = toMillis(now) ?? Date.now();
  const nowDate = new Date(nowMs);
  const steps: AutonomousStep[] = [];
  let enqueued = 0;

  for (let iteration = 0; iteration < MAX_AUTONOMOUS_STEPS; iteration += 1) {
    let state: AutonomousLeagueState | null;
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- catch-up steps are strictly sequential
      state = await loadAutonomousLeagueState(db, leagueId);
    } catch (error) {
      console.error("Failed to load autonomous league state:", error);
      break;
    }
    if (!state || state.operationMode !== "autonomous") {
      break;
    }
    const step = planAutonomousStep(state, nowMs);
    if (step === "none") {
      try {
        // oxlint-disable-next-line eslint/no-await-in-loop -- dedupe/queue write for blocked planned start
        enqueued += await notifyStartBlocked(db, state, env, nowMs);
      } catch (error) {
        console.error("Failed to notify blocked league start:", error);
      }
      break;
    }
    if (step === "start") {
      // oxlint-disable-next-line eslint/no-await-in-loop -- state machine step
      const started = await performStart(db, state, nowDate);
      if (!started) {
        break;
      }
      steps.push(step);
      continue;
    }
    if (step === "open_week") {
      // oxlint-disable-next-line eslint/no-await-in-loop -- state machine step
      const result = await performOpenWeek(db, state, env, nowMs, nowDate);
      enqueued += result.enqueued;
      if (!result.opened) {
        break;
      }
      steps.push(step);
      continue;
    }
    if (step === "close_week") {
      // oxlint-disable-next-line eslint/no-await-in-loop -- state machine step
      const closed = await performCloseWeek(db, state, nowMs);
      if (!closed) {
        break;
      }
      steps.push(step);
      continue;
    }
    if (step === "complete") {
      // oxlint-disable-next-line eslint/no-await-in-loop -- state machine step
      const result = await performCompleteSeason(db, state, env, nowDate);
      enqueued += result.enqueued;
      if (result.completed) {
        steps.push(step);
      }
      break;
    }
  }

  return { enqueued, steps };
};

const reminderCandidateRows = (db: Db, leagueId: string, nowMs: number) =>
  db
    .select({
      dueAt: leagueSessionMatchup.dueAt,
      id: leagueSessionMatchup.id,
      reminderStage: leagueSessionMatchup.reminderStage,
      status: leagueSessionMatchup.status,
    })
    .from(leagueSessionMatchup)
    .where(
      and(
        eq(leagueSessionMatchup.leagueId, leagueId),
        inArray(leagueSessionMatchup.status, ["scheduled", "in_progress"]),
        or(
          and(
            lt(leagueSessionMatchup.reminderStage, 2),
            lte(
              leagueSessionMatchup.dueAt,
              new Date(nowMs + REMINDER_DUE_SOON_MS)
            )
          ),
          and(
            lt(leagueSessionMatchup.reminderStage, 3),
            lte(
              leagueSessionMatchup.dueAt,
              new Date(nowMs + REMINDER_OVERDUE_MS)
            )
          )
        )
      )
    )
    .orderBy(leagueSessionMatchup.dueAt)
    .limit(REMINDER_CANDIDATE_LIMIT);

/**
 * Stage 2 / Stage 3 reminder CAS pass for one league. Returns only matchups
 * whose stage actually advanced so queue retries/concurrent passes never
 * double-notify.
 */
export const processAutonomousLeagueReminders = async (
  db: Db,
  leagueId: string,
  now: Date | number
): Promise<LeagueReminderEvent[]> => {
  const nowMs = toMillis(now) ?? Date.now();
  const nowDate = new Date(nowMs);
  const candidates = await reminderCandidateRows(db, leagueId, nowMs);
  if (candidates.length === 0) {
    return [];
  }

  const stage3Ids: string[] = [];
  const stage2Ids: string[] = [];
  for (const candidate of candidates) {
    if (candidate.dueAt === null) {
      continue;
    }
    const dueAtMs = candidate.dueAt.getTime();
    if (dueAtMs <= nowMs + REMINDER_OVERDUE_MS && candidate.reminderStage < 3) {
      stage3Ids.push(candidate.id);
    } else if (
      candidate.reminderStage < 2 &&
      dueAtMs <= nowMs + REMINDER_DUE_SOON_MS
    ) {
      stage2Ids.push(candidate.id);
    }
  }

  const events: LeagueReminderEvent[] = [];
  const updateStage = async (ids: string[], stage: 2 | 3) => {
    for (const chunk of chunkRows(ids, REMINDER_UPDATE_CHUNK)) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- CAS chunks keep D1 binds under 90
      const updated = await db
        .update(leagueSessionMatchup)
        .set({
          reminderSentAt: nowDate,
          reminderStage: stage,
          updatedAt: nowDate,
        })
        .where(
          and(
            inArray(leagueSessionMatchup.id, chunk),
            lt(leagueSessionMatchup.reminderStage, stage)
          )
        )
        .returning({ id: leagueSessionMatchup.id });
      for (const row of updated) {
        events.push({ matchupId: row.id, stage });
      }
    }
  };

  await updateStage(stage3Ids, 3);
  await updateStage(stage2Ids, 2);
  return events;
};

/**
 * Releases pending paid holds older than the 35-minute grace window and
 * recomputes the league's active entrant count. Safe to call repeatedly.
 */
export const expireLeagueCheckoutHoldsForLeague = async (
  db: Db,
  leagueId: string,
  now: Date | number
): Promise<number> => {
  const nowMs = toMillis(now) ?? Date.now();
  const nowDate = new Date(nowMs);
  const cutoff = nowMs - CHECKOUT_HOLD_GRACE_MS;
  const stalePayments = await db
    .select({
      id: leaguePayment.id,
      rosterMemberId: leaguePayment.rosterMemberId,
      userId: leaguePayment.userId,
    })
    .from(leaguePayment)
    .where(
      and(
        eq(leaguePayment.leagueId, leagueId),
        eq(leaguePayment.status, "pending"),
        or(
          lte(leaguePayment.createdAt, new Date(cutoff)),
          and(
            isNull(leaguePayment.createdAt),
            lte(leaguePayment.expiresAt, nowDate)
          )
        )
      )
    );
  if (stalePayments.length === 0) {
    return 0;
  }
  const paymentIds = stalePayments.map((payment) => payment.id);
  const rosterIds = [
    ...new Set(stalePayments.map((payment) => payment.rosterMemberId)),
  ];
  const statements: BatchItem<"sqlite">[] = [];
  for (const chunk of chunkRows(paymentIds, 80)) {
    statements.push(
      db
        .update(leaguePayment)
        .set({ status: "expired", updatedAt: nowDate })
        .where(
          and(
            inArray(leaguePayment.id, chunk),
            eq(leaguePayment.status, "pending")
          )
        ) as unknown as BatchItem<"sqlite">
    );
  }
  const staleUserIds = [
    ...new Set(stalePayments.map((payment) => payment.userId)),
  ];
  for (const chunk of chunkRows(rosterIds, 80)) {
    statements.push(
      db
        .update(leagueRosterMember)
        .set({
          active: false,
          squadLine: "STARTER",
          subForUserId: null,
          teamId: null,
          updatedAt: nowDate,
        })
        .where(
          and(
            inArray(leagueRosterMember.id, chunk),
            eq(leagueRosterMember.paymentStatus, "pending")
          )
        ) as unknown as BatchItem<"sqlite">
    );
  }
  for (const chunk of chunkRows(staleUserIds, 80)) {
    statements.push(
      db
        .update(leagueRosterMember)
        .set({ subForUserId: null, updatedAt: nowDate })
        .where(
          and(
            eq(leagueRosterMember.leagueId, leagueId),
            inArray(leagueRosterMember.subForUserId, chunk)
          )
        ) as unknown as BatchItem<"sqlite">
    );
  }
  statements.push(
    db
      .update(league)
      .set({
        currentUnits: sql`(SELECT count(*) FROM ${leagueRosterMember} WHERE ${leagueRosterMember.leagueId} = ${league.id} AND ${leagueRosterMember.active} = 1)`,
        updatedAt: nowDate,
      })
      .where(eq(league.id, leagueId)) as unknown as BatchItem<"sqlite">
  );
  await db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  return stalePayments.length;
};

const parsePlanState = (raw: string | null): SessionPlanState | null => {
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw) as SessionPlanState;
  } catch {
    return null;
  }
};

interface MatchupPlayerGroup {
  side: "a" | "b";
  slot: number;
  userId: string;
}

const groupMatchupPlayers = (
  rows: {
    matchupId: string;
    side: "a" | "b";
    slot: number;
    userId: string;
  }[]
): Map<string, MatchupPlayerGroup[]> => {
  const grouped = new Map<string, MatchupPlayerGroup[]>();
  for (const player of rows) {
    const list = grouped.get(player.matchupId) ?? [];
    list.push({
      side: player.side,
      slot: player.slot,
      userId: player.userId,
    });
    grouped.set(player.matchupId, list);
  }
  return grouped;
};

const loadPlayersForMatchupIds = async (
  db: Db,
  matchupIds: string[]
): Promise<Map<string, MatchupPlayerGroup[]>> => {
  if (matchupIds.length === 0) {
    return new Map();
  }
  const chunks = await Promise.all(
    chunkRows(matchupIds, REMINDER_UPDATE_CHUNK).map((ids) =>
      db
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
  return groupMatchupPlayers(chunks.flat());
};

const loadStandingsSource = async (
  db: Db,
  leagueId: string
): Promise<{
  computed: ComputedStanding[];
  matchupRows: (typeof leagueSessionMatchup.$inferSelect)[];
  playersByMatchup: Map<string, MatchupPlayerGroup[]>;
}> => {
  const [record] = await db
    .select()
    .from(league)
    .where(eq(league.id, leagueId))
    .limit(1);
  if (!record) {
    throw new Error(`League not found: ${leagueId}`);
  }

  const [
    divisionRows,
    sessionRows,
    matchupRows,
    rosterRows,
    teamRows,
    checkInRows,
    existingStandingRows,
  ] = await Promise.all([
    db
      .select()
      .from(leagueDivision)
      .where(eq(leagueDivision.leagueId, leagueId)),
    db.select().from(leagueSession).where(eq(leagueSession.leagueId, leagueId)),
    db
      .select()
      .from(leagueSessionMatchup)
      .where(eq(leagueSessionMatchup.leagueId, leagueId)),
    db
      .select()
      .from(leagueRosterMember)
      .where(
        and(
          eq(leagueRosterMember.leagueId, leagueId),
          eq(leagueRosterMember.active, true)
        )
      ),
    db.select().from(leagueTeam).where(eq(leagueTeam.leagueId, leagueId)),
    db.select().from(leagueCheckIn).where(eq(leagueCheckIn.leagueId, leagueId)),
    db
      .select()
      .from(leagueStanding)
      .where(eq(leagueStanding.leagueId, leagueId)),
  ]);

  const matchupIds = matchupRows.map((row) => row.id);
  const playersByMatchup = await loadPlayersForMatchupIds(db, matchupIds);
  const sessionById = new Map(
    sessionRows.map((session) => [session.id, session])
  );

  const format = resolveSessionFormatLocal(record);
  const isTeamSubjects =
    PRESETS[format].requiresTeams || record.matchupType === "team";
  const existingByKey = new Map(
    existingStandingRows.map((row) => [
      `${row.subjectType}:${row.subjectId}`,
      row,
    ])
  );

  const subjects: StandingsSubject[] = isTeamSubjects
    ? teamRows.map((team, index) => {
        const existing = existingByKey.get(`team:${team.id}`);
        return {
          displayName: team.name,
          divisionId: team.divisionId ?? null,
          ladderStep: existing?.ladderStep ?? null,
          previousStep: existing?.previousStep ?? null,
          rating: team.skill ?? null,
          seedIndex: index,
          stepDelta: existing?.stepDelta ?? null,
          subjectId: team.id,
          subjectType: "team",
        };
      })
    : rosterRows.map((member, index) => {
        const existing = existingByKey.get(`user:${member.userId}`);
        return {
          displayName: member.displayName,
          divisionId: member.divisionId ?? null,
          ladderStep: existing?.ladderStep ?? null,
          previousStep: existing?.previousStep ?? null,
          rating: member.rating ?? null,
          seedIndex: index,
          stepDelta: existing?.stepDelta ?? null,
          subjectId: member.userId,
          subjectType: "user",
        };
      });

  const matchups: StandingsMatchup[] = matchupRows.map((matchup) => {
    const players = playersByMatchup.get(matchup.id) ?? [];
    const session = sessionById.get(matchup.sessionId);
    const gamesWon = parseGamesWon(matchup.gamesJson);
    return {
      completedAt: matchup.completedAt ?? null,
      divisionId: matchup.divisionId ?? null,
      gamesWonA: gamesWon?.a ?? null,
      gamesWonB: gamesWon?.b ?? null,
      id: matchup.id,
      roundNumber: matchup.roundNumber,
      sessionId: matchup.sessionId,
      sessionNumber: session?.sessionNumber ?? 0,
      sideALabel: matchup.sideALabel ?? null,
      sideAPlayers: players
        .filter((player) => player.side === "a")
        .toSorted((left, right) => left.slot - right.slot)
        .map((player) => player.userId),
      sideAPoints: matchup.sideAScore ?? null,
      sideATeamId: matchup.sideATeamId ?? null,
      sideBLabel: matchup.sideBLabel ?? null,
      sideBPlayers: players
        .filter((player) => player.side === "b")
        .toSorted((left, right) => left.slot - right.slot)
        .map((player) => player.userId),
      sideBPoints: matchup.sideBScore ?? null,
      sideBTeamId: matchup.sideBTeamId ?? null,
      status: matchup.status as MatchupStatus,
      winnerSide: matchup.winnerSide ?? null,
    };
  });

  const source: StandingsSource = {
    checkIns: checkInRows.map((row) => ({
      sessionId: row.sessionId,
      status: row.status as CheckInStatus,
      userId: row.userId,
    })),
    divisions: divisionRows.map((division) => ({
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
      sessionFormat: format,
      standingsSort: parseStandingsSortLocal(
        record.standingsSort,
        record.containerType
      ),
    },
    matchups,
    sessions: sessionRows.map((session) => ({
      divisionId: session.divisionId ?? null,
      id: session.id,
      scheduledAt: session.scheduledAt,
      sessionNumber: session.sessionNumber,
      status: session.status,
    })),
    subjects,
  };

  return {
    computed: computeSeasonStandings(source),
    matchupRows,
    playersByMatchup,
  };
};

const parseGamesWon = (raw: string | null): { a: number; b: number } | null => {
  if (!raw) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      let a = 0;
      let b = 0;
      for (const game of parsed) {
        if (typeof game === "object" && game !== null && "winnerSide" in game) {
          const winner = (game as { winnerSide?: unknown }).winnerSide;
          if (winner === "a") {
            a += 1;
          } else if (winner === "b") {
            b += 1;
          }
        }
      }
      return { a, b };
    }
  } catch {
    return null;
  }
  return null;
};

/**
 * Self-contained session-complete path: auto-void is done by the caller,
 * standings are recomputed and persisted, ladder moves/history are recorded,
 * and the session transitions active -> completed under a CAS guard.
 */
const applyLadderSteps = (args: {
  leagueId: string;
  matchupRows: (typeof leagueSessionMatchup.$inferSelect)[];
  nowDate: Date;
  planState: ReturnType<typeof parsePlanState>;
  playersByMatchup: Map<string, MatchupPlayerGroup[]>;
  record: typeof league.$inferSelect;
  rows: ComputedStanding[];
  sessionId: string;
}): {
  historyRows: (typeof leagueLadderStepHistory.$inferInsert)[];
  rows: ComputedStanding[];
} => {
  const { leagueId, nowDate, planState, record, sessionId } = args;
  const historyRows: (typeof leagueLadderStepHistory.$inferInsert)[] = [];
  if (record.containerType !== "ladder" || !planState?.lockedPods) {
    return { historyRows, rows: args.rows };
  }

  const sessionMatchups: LadderSessionMatchup[] = args.matchupRows
    .filter((matchup) => matchup.sessionId === sessionId)
    .map((matchup) => {
      const players = args.playersByMatchup.get(matchup.id) ?? [];
      return {
        sideAPlayers: players
          .filter((player) => player.side === "a")
          .toSorted((left, right) => left.slot - right.slot)
          .map((player) => player.userId),
        sideAPoints: matchup.sideAScore ?? 0,
        sideBPlayers: players
          .filter((player) => player.side === "b")
          .toSorted((left, right) => left.slot - right.slot)
          .map((player) => player.userId),
        sideBPoints: matchup.sideBScore ?? 0,
        status: matchup.status as MatchupStatus,
        winnerSide: matchup.winnerSide ?? null,
      };
    });
  const currentSteps: Record<string, number> = {};
  for (const row of args.rows) {
    if (row.ladderStep !== null) {
      currentSteps[row.subjectId] = row.ladderStep;
    }
  }
  const moves = computeLadderMoves({
    currentSteps,
    pods: planState.lockedPods.map((pod) => ({
      memberUserIds: pod.memberIds,
      podIndex: pod.podIndex,
    })),
    sessionMatchups,
    stepFloor: record.ladderStepFloor,
  });
  const moveByUser = new Map(moves.map((move) => [move.userId, move]));
  const rows = args.rows.map((row) => {
    const move = moveByUser.get(row.subjectId);
    if (!move) {
      return row;
    }
    return {
      ...row,
      ladderStep: move.toStep,
      previousStep: move.fromStep,
      stepDelta: move.delta,
    };
  });
  for (const move of moves) {
    if (move.delta === 0 && move.reason === "hold_incomplete") {
      continue;
    }
    const subject = rows.find((row) => row.subjectId === move.userId);
    historyRows.push({
      createdAt: nowDate,
      createdByUserId: null,
      delta: move.delta,
      divisionId: subject?.divisionId ?? null,
      fromStep: move.fromStep,
      id: createId(),
      leagueId,
      reason: move.reason,
      sessionId,
      toStep: move.toStep,
      userId: move.userId,
    });
  }
  return { historyRows, rows };
};

const revertSessionCompletion = async (args: {
  db: Db;
  leagueId: string;
  previousEndedAt: Date | null;
  sessionId: string;
  updatedAt: Date;
}) => {
  try {
    await args.db
      .update(leagueSession)
      .set({
        endedAt: args.previousEndedAt,
        status: "active",
        updatedAt: args.updatedAt,
      })
      .where(
        and(
          eq(leagueSession.id, args.sessionId),
          eq(leagueSession.leagueId, args.leagueId),
          eq(leagueSession.status, "completed")
        )
      );
  } catch (error) {
    console.error("Failed to revert incomplete session completion:", error);
  }
};

export const completeAutonomousSession = async (
  db: Db,
  leagueId: string,
  sessionId: string,
  now: Date | number
): Promise<boolean> => {
  const nowMs = toMillis(now) ?? Date.now();
  const nowDate = new Date(nowMs);
  const [record] = await db
    .select()
    .from(league)
    .where(eq(league.id, leagueId))
    .limit(1);
  if (!record) {
    return false;
  }
  const [session] = await db
    .select()
    .from(leagueSession)
    .where(
      and(eq(leagueSession.id, sessionId), eq(leagueSession.leagueId, leagueId))
    )
    .limit(1);
  if (!session || session.status !== "active") {
    return false;
  }
  const [closed] = await db
    .update(leagueSession)
    .set({ endedAt: nowDate, status: "completed", updatedAt: nowDate })
    .where(
      and(
        eq(leagueSession.id, sessionId),
        eq(leagueSession.leagueId, leagueId),
        eq(leagueSession.status, "active")
      )
    )
    .returning({ id: leagueSession.id });
  if (!closed) {
    return false;
  }

  try {
    return await persistCompletedSession({
      db,
      leagueId,
      nowDate,
      record,
      session,
      sessionId,
    });
  } catch (error) {
    await revertSessionCompletion({
      db,
      leagueId,
      previousEndedAt: session.endedAt ?? null,
      sessionId,
      updatedAt: nowDate,
    });
    throw error;
  }
};

const persistCompletedSession = async (args: {
  db: Db;
  leagueId: string;
  nowDate: Date;
  record: typeof league.$inferSelect;
  session: typeof leagueSession.$inferSelect;
  sessionId: string;
}): Promise<boolean> => {
  const { db, leagueId, nowDate, record, session, sessionId } = args;
  const { computed, matchupRows, playersByMatchup } = await loadStandingsSource(
    db,
    leagueId
  );
  const planState = parsePlanState(session.planJson);
  const ladder = applyLadderSteps({
    leagueId,
    matchupRows,
    nowDate,
    planState,
    playersByMatchup,
    record,
    rows: computed.map((row) => ({ ...row })),
    sessionId,
  });
  const { historyRows, rows } = ladder;

  const standingRows: (typeof leagueStanding.$inferInsert)[] = rows.map(
    (row) => ({
      avgPointDiff: row.avgPointDiff,
      divisionId: row.divisionId,
      eligible: row.eligible,
      gamesLost: row.gamesLost,
      gamesWon: row.gamesWon,
      id: createId(),
      ladderStep: row.ladderStep,
      lastPlayedAt: row.lastPlayedAt,
      leagueId,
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
      updatedAt: nowDate,
      winPct: row.winPct,
    })
  );

  const statements: BatchItem<"sqlite">[] = [
    db
      .delete(leagueStanding)
      .where(
        eq(leagueStanding.leagueId, leagueId)
      ) as unknown as BatchItem<"sqlite">,
  ];
  for (const chunk of chunkRows(standingRows, LEAGUE_STANDING_INSERT_CHUNK)) {
    statements.push(
      db.insert(leagueStanding).values(chunk) as unknown as BatchItem<"sqlite">
    );
  }
  if (record.containerType === "ladder") {
    statements.push(
      db
        .delete(leagueLadderStepHistory)
        .where(
          eq(leagueLadderStepHistory.sessionId, sessionId)
        ) as unknown as BatchItem<"sqlite">
    );
    for (const chunk of chunkRows(historyRows, LADDER_HISTORY_INSERT_CHUNK)) {
      statements.push(
        db
          .insert(leagueLadderStepHistory)
          .values(chunk) as unknown as BatchItem<"sqlite">
      );
    }
  }
  await db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  return true;
};
