import type { createDb } from "@rallycaststv/db";
import { user } from "@rallycaststv/db/schema/auth";
import { organization } from "@rallycaststv/db/schema/domain";
import {
  league,
  leagueDivision,
  leagueRosterMember,
  leagueSession,
  leagueStanding,
  leagueTeam,
} from "@rallycaststv/db/schema/leagues";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Context } from "hono";

import { getOrgManagerRole } from "../../lib/league/access";
import {
  LADDER_DEFAULT_SORT,
  LEAGUE_DEFAULT_SORT,
  legacyFormatToModern,
} from "../../lib/league/presets";
import type {
  LeagueContainer,
  MatchupType,
  SessionFormat,
  StandingSortKey,
} from "../../lib/league/types";

export const validationFailureBody = (issues: unknown) => ({
  code: "VALIDATION_ERROR" as const,
  details: issues,
  message: "Validation failed" as const,
});

/** Business-rule validation failure (422): same code, specific message. */
export const validationErrorBody = (
  message: string,
  details?: Record<string, unknown>
) => ({
  code: "VALIDATION_ERROR" as const,
  ...(details === undefined ? {} : { details }),
  message,
});

/**
 * Zod request-shape failures are 400 with a consistent body (spec 5.8).
 * Cross-field business rules (container/format mismatch, capacity below the
 * current roster, date ranges) are checked inside handlers and return 422
 * with the same `VALIDATION_ERROR` code and a specific message.
 */
type ValidationResult =
  | { success: true }
  | { error: { issues: unknown }; success: false };

export const validationHook = (result: ValidationResult, c: Context) => {
  if (result.success) {
    return;
  }
  return c.json(validationFailureBody(result.error.issues), 400);
};

export type Db = ReturnType<typeof createDb>;
export type LeagueRecord = typeof league.$inferSelect;
export type OrganizationRecord = typeof organization.$inferSelect;
export type RosterMemberRecord = typeof leagueRosterMember.$inferSelect;

export const DEFAULT_COURT_LABELS = ["Court 1", "Court 2", "Court 3"] as const;

/** Spec 8.1: ladders default to a 52-week continuous season on create. */
export const LADDER_SEASON_WEEKS = 52;

export const PUBLIC_STATUSES = ["recruiting", "active", "playoffs"] as const;

/** Keep each IN (...) well under D1's 100 bound-parameter statement limit. */
const QUERY_ID_CHUNK = 45;

export const chunkIds = (ids: string[]): string[][] => {
  const unique = [...new Set(ids)];
  const chunks: string[][] = [];
  for (let index = 0; index < unique.length; index += QUERY_ID_CHUNK) {
    chunks.push(unique.slice(index, index + QUERY_ID_CHUNK));
  }
  return chunks;
};

export const STANDING_SORT_KEYS: StandingSortKey[] = [
  "win_pct",
  "avg_point_diff",
  "sessions_played",
  "points_for",
  "ladder_step",
  "last_played_at",
  "name",
];

const isStandingSortKey = (value: string): value is StandingSortKey =>
  (STANDING_SORT_KEYS as string[]).includes(value);

export interface OrganizationSummary {
  city: string | null;
  id: string;
  logoUrl: string | null;
  name: string;
  slug: string;
  state: string | null;
}

export interface NextSessionSummary {
  id: string;
  scheduledAt: string;
  sessionNumber: number;
  status: string;
}

export interface LeagueSummary {
  bestOf: number;
  checkInMode: boolean;
  checkInWindowMinutes: number;
  containerType: LeagueContainer;
  courtLabels: string[];
  createdAt: string;
  currentUnits: number;
  currentWeek: number;
  dayOfWeek: number | null;
  description: string | null;
  divisionLabel: string | null;
  entryFeeCents: number;
  format: string;
  id: string;
  joinCode: string | null;
  ladderRollingCap: number;
  ladderStepFloor: number;
  locationLabel: string;
  matchupType: MatchupType;
  maxUnits: number;
  name: string;
  nextSession: NextSessionSummary | null;
  organization: OrganizationSummary | null;
  organizationId: string | null;
  participationGraceSessions: number;
  participationMinPct: number;
  playoffEventId: string | null;
  playoffSeededAt: string | null;
  pointTarget: number;
  poolSize: number;
  roundDurationMinutes: number;
  roundsPerNight: number;
  seasonEndAt: string | null;
  seasonStartAt: string | null;
  seasonWeeks: number;
  sessionFormat: SessionFormat | null;
  skillMax: number | null;
  skillMin: number | null;
  standingsSort: StandingSortKey[];
  startTime: string | null;
  status: string;
  timeZone: string | null;
  updatedAt: string;
  venueId: string | null;
  visibility: "hidden" | "private" | "public";
  winBy: number;
}

export interface DivisionRow {
  id: string;
  ladderStepFloor: number | null;
  leagueId: string;
  maxUnits: number | null;
  name: string;
  skillMax: number | null;
  skillMin: number | null;
  sortOrder: number;
}

export interface TeamRow {
  active: boolean;
  captainUserId: string;
  divisionId: string | null;
  id: string;
  leagueId: string;
  name: string;
  skill: number | null;
  starters: {
    displayName: string;
    image: string | null;
    rating: number | null;
    userId: string;
    username: string | null;
  }[];
  subs: {
    displayName: string;
    subForUserId: string | null;
    userId: string;
    username: string | null;
  }[];
}

export interface RosterMemberRow {
  active: boolean;
  createdAt: string | null;
  displayName: string;
  divisionId: string | null;
  id: string;
  image: string | null;
  isSub: boolean;
  paymentStatus: "free" | "paid" | "pending";
  rating: number | null;
  squadLine: string;
  subForUserId: string | null;
  teamId: string | null;
  teamName: string | null;
  userId: string;
  username: string | null;
}

export interface StandingRow {
  avgPointDiff: number;
  displayName: string;
  divisionId: string | null;
  divisionName: string | null;
  eligible: boolean;
  gamesLost: number;
  gamesWon: number;
  id: string;
  image: string | null;
  lastPlayedAt: string | null;
  ladderStep: number | null;
  leagueId: string;
  matchesLost: number;
  matchesTied: number;
  matchesWon: number;
  participationPct: number;
  pointDiff: number;
  pointsAgainst: number;
  pointsFor: number;
  previousStep: number | null;
  rank: number;
  sessionsEligible: number;
  sessionsPlayed: number;
  stepDelta: number | null;
  subjectId: string;
  subjectType: "team" | "user";
  username: string | null;
  winPct: number;
}

export interface SessionSummary {
  checkedInCount: number;
  courtLabels: string[];
  currentRound: number;
  divisionId: string | null;
  id: string;
  leagueId: string;
  roundCount: number;
  scheduledAt: string;
  sessionFormat: SessionFormat | null;
  sessionNumber: number;
  status: string;
  title: string | null;
  weekNumber: number;
}

export interface UserSummary {
  id: string;
  image: string | null;
  name: string;
  username: string | null;
}

const toIso = (value: Date | null): string | null =>
  value ? value.toISOString() : null;

export const parseCourtLabels = (raw: string | null): string[] => {
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const labels = parsed.filter(
          (item): item is string =>
            typeof item === "string" && item.trim().length > 0
        );
        if (labels.length > 0) {
          return labels;
        }
      }
    } catch {
      // Fall through to the default court labels.
    }
  }
  return [...DEFAULT_COURT_LABELS];
};

export const parseStandingsSort = (
  raw: string | null,
  containerType: LeagueContainer
): StandingSortKey[] => {
  const fallback =
    containerType === "ladder" ? LADDER_DEFAULT_SORT : LEAGUE_DEFAULT_SORT;
  if (!raw) {
    return [...fallback];
  }
  const parsed = raw
    .split(",")
    .map((value) => value.trim())
    .filter(isStandingSortKey);
  return parsed.length > 0 ? parsed : [...fallback];
};

export const resolveSessionFormat = (
  record: Pick<LeagueRecord, "format" | "sessionFormat">
): SessionFormat =>
  record.sessionFormat ?? legacyFormatToModern(record.format).sessionFormat;

export const toOrganizationSummary = (
  record: OrganizationRecord
): OrganizationSummary => ({
  city: record.city ?? null,
  id: record.id,
  logoUrl: record.logoUrl ?? null,
  name: record.name,
  slug: record.slug,
  state: record.state ?? null,
});

export const toLeagueSummary = (
  record: LeagueRecord,
  options: {
    includeJoinCode?: boolean;
    nextSession?: NextSessionSummary | null;
    organization?: OrganizationSummary | null;
  } = {}
): LeagueSummary => ({
  bestOf: record.bestOf,
  checkInMode: record.checkInMode,
  checkInWindowMinutes: record.checkInWindowMinutes,
  containerType: record.containerType,
  courtLabels: parseCourtLabels(record.courtLabelsJson),
  createdAt: record.createdAt.toISOString(),
  currentUnits: record.currentUnits,
  currentWeek: record.currentWeek,
  dayOfWeek: record.dayOfWeek ?? null,
  description: record.description ?? null,
  divisionLabel: record.divisionLabel ?? null,
  entryFeeCents: record.entryFeeCents,
  format: record.format,
  id: record.id,
  joinCode: options.includeJoinCode ? (record.joinCode ?? null) : null,
  ladderRollingCap: record.ladderRollingCap,
  ladderStepFloor: record.ladderStepFloor,
  locationLabel: record.locationLabel,
  matchupType: record.matchupType,
  maxUnits: record.maxUnits,
  name: record.name,
  nextSession: options.nextSession ?? null,
  organization: options.organization ?? null,
  organizationId: record.organizationId ?? null,
  participationGraceSessions: record.participationGraceSessions,
  participationMinPct: record.participationMinPct,
  playoffEventId: record.playoffEventId ?? null,
  playoffSeededAt: toIso(record.playoffSeededAt),
  pointTarget: record.pointTarget,
  poolSize: record.poolSize,
  roundDurationMinutes: record.roundDurationMinutes,
  roundsPerNight: record.roundsPerNight,
  seasonEndAt: toIso(record.seasonEndAt),
  seasonStartAt: toIso(record.seasonStartAt),
  seasonWeeks: record.seasonWeeks,
  sessionFormat: resolveSessionFormat(record),
  skillMax: record.skillMax ?? null,
  skillMin: record.skillMin ?? null,
  standingsSort: parseStandingsSort(record.standingsSort, record.containerType),
  startTime: record.startTime ?? null,
  status: record.status,
  timeZone: record.timeZone ?? null,
  updatedAt: record.updatedAt.toISOString(),
  venueId: record.venueId ?? null,
  visibility: record.visibility,
  winBy: record.winBy,
});

export const listNextSessions = async (
  db: Db,
  leagueIds: string[]
): Promise<Map<string, NextSessionSummary>> => {
  const result = new Map<string, NextSessionSummary>();
  const chunks = chunkIds(leagueIds);
  if (chunks.length === 0) {
    return result;
  }
  const sessionChunks = await Promise.all(
    chunks.map((chunk) =>
      db
        .select({
          id: leagueSession.id,
          leagueId: leagueSession.leagueId,
          scheduledAt: leagueSession.scheduledAt,
          sessionNumber: leagueSession.sessionNumber,
          status: leagueSession.status,
        })
        .from(leagueSession)
        .where(
          and(
            inArray(leagueSession.leagueId, chunk),
            inArray(leagueSession.status, ["scheduled", "check_in", "active"])
          )
        )
        .orderBy(asc(leagueSession.scheduledAt))
    )
  );
  for (const sessions of sessionChunks) {
    for (const session of sessions) {
      const scheduledAt = session.scheduledAt.toISOString();
      const existing = result.get(session.leagueId);
      if (!existing || scheduledAt < existing.scheduledAt) {
        result.set(session.leagueId, {
          id: session.id,
          scheduledAt,
          sessionNumber: session.sessionNumber,
          status: session.status,
        });
      }
    }
  }
  return result;
};

export const listDivisions = async (
  db: Db,
  leagueId: string
): Promise<DivisionRow[]> => {
  const rows = await db
    .select()
    .from(leagueDivision)
    .where(eq(leagueDivision.leagueId, leagueId))
    .orderBy(asc(leagueDivision.sortOrder), asc(leagueDivision.createdAt));
  return rows.map((row) => ({
    id: row.id,
    ladderStepFloor: row.ladderStepFloor ?? null,
    leagueId: row.leagueId,
    maxUnits: row.maxUnits ?? null,
    name: row.name,
    skillMax: row.skillMax ?? null,
    skillMin: row.skillMin ?? null,
    sortOrder: row.sortOrder,
  }));
};

export const listTeamRows = async (
  db: Db,
  leagueId: string
): Promise<TeamRow[]> => {
  const [teams, memberships] = await Promise.all([
    db
      .select()
      .from(leagueTeam)
      .where(eq(leagueTeam.leagueId, leagueId))
      .orderBy(asc(leagueTeam.name)),
    db
      .select({
        member: leagueRosterMember,
        user: {
          id: user.id,
          image: user.image,
          name: user.name,
          username: user.username,
        },
      })
      .from(leagueRosterMember)
      .innerJoin(user, eq(leagueRosterMember.userId, user.id))
      .where(
        and(
          eq(leagueRosterMember.leagueId, leagueId),
          eq(leagueRosterMember.active, true)
        )
      ),
  ]);

  const byTeam = new Map<string, typeof memberships>();
  for (const row of memberships) {
    if (!row.member.teamId) {
      continue;
    }
    const existing = byTeam.get(row.member.teamId) ?? [];
    existing.push(row);
    byTeam.set(row.member.teamId, existing);
  }

  return teams.map((team) => {
    const rows = byTeam.get(team.id) ?? [];
    return {
      active: team.active,
      captainUserId: team.captainUserId,
      divisionId: team.divisionId ?? null,
      id: team.id,
      leagueId: team.leagueId,
      name: team.name,
      skill: team.skill ?? null,
      starters: rows
        .filter((row) => row.member.squadLine !== "SUB")
        .map((row) => ({
          displayName: row.member.displayName || row.user.name,
          image: row.user.image ?? null,
          rating: row.member.rating ?? null,
          userId: row.user.id,
          username: row.user.username ?? null,
        })),
      subs: rows
        .filter((row) => row.member.squadLine === "SUB")
        .map((row) => ({
          displayName: row.member.displayName || row.user.name,
          subForUserId: row.member.subForUserId ?? null,
          userId: row.user.id,
          username: row.user.username ?? null,
        })),
    };
  });
};

export const toRosterMemberRow = (
  member: RosterMemberRecord,
  memberUser: UserSummary,
  teamName: string | null
): RosterMemberRow => ({
  active: member.active,
  createdAt: toIso(member.createdAt),
  displayName: member.displayName || memberUser.name,
  divisionId: member.divisionId ?? null,
  id: member.id,
  image: memberUser.image ?? null,
  isSub: member.squadLine === "SUB",
  paymentStatus: member.paymentStatus,
  rating: member.rating ?? null,
  squadLine: member.squadLine,
  subForUserId: member.subForUserId ?? null,
  teamId: member.teamId ?? null,
  teamName,
  userId: member.userId,
  username: memberUser.username ?? null,
});

export const listStandings = async (
  db: Db,
  leagueId: string
): Promise<StandingRow[]> => {
  const [divisions, standingRows, rosterRows] = await Promise.all([
    db
      .select()
      .from(leagueDivision)
      .where(eq(leagueDivision.leagueId, leagueId)),
    db
      .select()
      .from(leagueStanding)
      .where(eq(leagueStanding.leagueId, leagueId))
      .orderBy(asc(leagueStanding.rank), asc(leagueStanding.id)),
    db
      .select({
        active: leagueRosterMember.active,
        createdAt: leagueRosterMember.createdAt,
        displayName: leagueRosterMember.displayName,
        userId: leagueRosterMember.userId,
      })
      .from(leagueRosterMember)
      .where(eq(leagueRosterMember.leagueId, leagueId)),
  ]);
  const divisionNameById = new Map(
    divisions.map((division) => [division.id, division.name])
  );
  // Match loadStandingsSource's subject display name: active rows first,
  // earliest joiner wins, roster display name falls back to account name.
  const rosterNameByUser = new Map<string, string>();
  for (const member of rosterRows.toSorted(
    (left, right) =>
      Number(right.active) - Number(left.active) ||
      (left.createdAt?.getTime() ?? 0) - (right.createdAt?.getTime() ?? 0)
  )) {
    if (member.displayName && !rosterNameByUser.has(member.userId)) {
      rosterNameByUser.set(member.userId, member.displayName);
    }
  }

  if (standingRows.length > 0) {
    const userIds = standingRows
      .filter((row) => row.subjectType === "user")
      .map((row) => row.subjectId);
    const teamIds = standingRows
      .filter((row) => row.subjectType === "team")
      .map((row) => row.subjectId);
    const [userChunks, teamChunks] = await Promise.all([
      Promise.all(
        chunkIds(userIds).map((chunk) =>
          db
            .select({
              id: user.id,
              image: user.image,
              name: user.name,
              username: user.username,
            })
            .from(user)
            .where(inArray(user.id, chunk))
        )
      ),
      Promise.all(
        chunkIds(teamIds).map((chunk) =>
          db
            .select({
              id: leagueTeam.id,
              name: leagueTeam.name,
            })
            .from(leagueTeam)
            .where(inArray(leagueTeam.id, chunk))
        )
      ),
    ]);
    const userById = new Map(userChunks.flat().map((row) => [row.id, row]));
    const teamById = new Map(teamChunks.flat().map((row) => [row.id, row]));

    return standingRows.map((row) => {
      const memberUser =
        row.subjectType === "user" ? userById.get(row.subjectId) : undefined;
      const team =
        row.subjectType === "team" ? teamById.get(row.subjectId) : undefined;
      return {
        avgPointDiff: row.avgPointDiff,
        displayName:
          row.subjectType === "user"
            ? (rosterNameByUser.get(row.subjectId) ??
              memberUser?.name ??
              "Player")
            : (team?.name ?? "Team"),
        divisionId: row.divisionId ?? null,
        divisionName: row.divisionId
          ? (divisionNameById.get(row.divisionId) ?? null)
          : null,
        eligible: row.eligible,
        gamesLost: row.gamesLost,
        gamesWon: row.gamesWon,
        id: row.id,
        image: memberUser?.image ?? null,
        ladderStep: row.ladderStep ?? null,
        lastPlayedAt: toIso(row.lastPlayedAt),
        leagueId: row.leagueId,
        matchesLost: row.matchesLost,
        matchesTied: row.matchesTied,
        matchesWon: row.matchesWon,
        participationPct: row.participationPct,
        pointDiff: row.pointDiff,
        pointsAgainst: row.pointsAgainst,
        pointsFor: row.pointsFor,
        previousStep: row.previousStep ?? null,
        rank: row.rank,
        sessionsEligible: row.sessionsEligible,
        sessionsPlayed: row.sessionsPlayed,
        stepDelta: row.stepDelta ?? null,
        subjectId: row.subjectId,
        subjectType: row.subjectType,
        username: memberUser?.username ?? null,
        winPct: row.winPct,
      };
    });
  }

  const teams = await db
    .select()
    .from(leagueTeam)
    .where(eq(leagueTeam.leagueId, leagueId))
    .orderBy(desc(leagueTeam.teamPoints), desc(leagueTeam.pointsDiff));
  return teams.map((team, index) => {
    const matchesPlayed = team.matchesWon + team.matchesLost;
    return {
      avgPointDiff: matchesPlayed > 0 ? team.pointsDiff / matchesPlayed : 0,
      displayName: team.name,
      divisionId: team.divisionId ?? null,
      divisionName: team.divisionId
        ? (divisionNameById.get(team.divisionId) ?? null)
        : null,
      eligible: true,
      gamesLost: 0,
      gamesWon: 0,
      id: team.id,
      image: null,
      ladderStep: null,
      lastPlayedAt: null,
      leagueId: team.leagueId,
      matchesLost: team.matchesLost,
      matchesTied: 0,
      matchesWon: team.matchesWon,
      participationPct: 0,
      pointDiff: team.pointsDiff,
      pointsAgainst: team.teamPoints - team.pointsDiff,
      pointsFor: team.teamPoints,
      previousStep: null,
      rank: index + 1,
      sessionsEligible: 0,
      sessionsPlayed: 0,
      stepDelta: null,
      subjectId: team.id,
      subjectType: "team" as const,
      username: null,
      winPct: matchesPlayed > 0 ? team.matchesWon / matchesPlayed : 0,
    };
  });
};

export const toSessionSummary = (
  session: typeof leagueSession.$inferSelect
): SessionSummary => ({
  checkedInCount: session.checkedInCount,
  courtLabels: parseCourtLabels(session.courtLabelsJson),
  currentRound: session.currentRound,
  divisionId: session.divisionId ?? null,
  id: session.id,
  leagueId: session.leagueId,
  roundCount: session.roundCount,
  scheduledAt: session.scheduledAt.toISOString(),
  sessionFormat: session.sessionFormat ?? null,
  sessionNumber: session.sessionNumber,
  status: session.status,
  title: session.title ?? null,
  weekNumber: session.weekNumber,
});

export const countActiveRoster = async (
  db: Db,
  leagueId: string
): Promise<number> => {
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(leagueRosterMember)
    .where(
      and(
        eq(leagueRosterMember.leagueId, leagueId),
        eq(leagueRosterMember.active, true)
      )
    );
  return Number(row?.count ?? 0);
};

export const recomputeCurrentUnits = async (
  db: Db,
  leagueId: string
): Promise<number> => {
  const currentUnits = await countActiveRoster(db, leagueId);
  await db.update(league).set({ currentUnits }).where(eq(league.id, leagueId));
  return currentUnits;
};

// 64 URL-safe characters, so reducing a random byte modulo 64 is uniform.
const JOIN_CODE_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export const generateJoinCode = (): string => {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let code = "";
  for (const byte of bytes) {
    code += JOIN_CODE_ALPHABET[byte % JOIN_CODE_ALPHABET.length];
  }
  return code;
};

const findAvailableJoinCode = async (
  db: Db,
  attemptsLeft: number
): Promise<string | null> => {
  if (attemptsLeft <= 0) {
    return null;
  }
  const code = generateJoinCode();
  const [existing] = await db
    .select({ id: league.id })
    .from(league)
    .where(eq(league.joinCode, code))
    .limit(1);
  if (!existing) {
    return code;
  }
  return findAvailableJoinCode(db, attemptsLeft - 1);
};

export const generateUniqueJoinCode = async (db: Db): Promise<string> => {
  const code = await findAvailableJoinCode(db, 10);
  if (!code) {
    throw new Error("Could not generate a unique join code");
  }
  return code;
};

export const normalizeUsername = (value: string): string =>
  value.trim().toLowerCase();

export const findUserByUsername = async (
  db: Db,
  username: string
): Promise<UserSummary | null> => {
  const normalized = normalizeUsername(username);
  const selectUser = {
    id: user.id,
    image: user.image,
    name: user.name,
    username: user.username,
  };
  // Prefer the unique username column, then fall back to the non-unique
  // displayUsername with a deterministic order.
  const [byUsername] = await db
    .select(selectUser)
    .from(user)
    .where(sql`lower(${user.username}) = ${normalized}`)
    .limit(1);
  if (byUsername) {
    return byUsername;
  }
  const [byDisplayUsername] = await db
    .select(selectUser)
    .from(user)
    .where(sql`lower(${user.displayUsername}) = ${normalized}`)
    .orderBy(asc(user.id))
    .limit(1);
  return byDisplayUsername ?? null;
};

export const resolvePublicLeagueAccess = async (
  db: Db,
  leagueId: string,
  authUserId: string | undefined,
  code: string | undefined
): Promise<
  | {
      league: LeagueRecord;
      manager: boolean;
      matchingCode: boolean;
      ok: true;
      organization: OrganizationRecord | null;
    }
  | { ok: false }
> => {
  const [record] = await db
    .select()
    .from(league)
    .where(eq(league.id, leagueId))
    .limit(1);
  if (!record || !record.organizationId) {
    return { ok: false };
  }
  if (record.visibility === "hidden") {
    return { ok: false };
  }
  const matchingCode = Boolean(
    code && record.joinCode && code === record.joinCode
  );
  const manager = authUserId
    ? (await getOrgManagerRole(db, record.organizationId, authUserId)) !== null
    : false;
  if (record.visibility === "private" && !manager && !matchingCode) {
    return { ok: false };
  }
  const [org] = await db
    .select()
    .from(organization)
    .where(eq(organization.id, record.organizationId))
    .limit(1);
  return {
    league: record,
    manager,
    matchingCode,
    ok: true,
    organization: org ?? null,
  };
};
