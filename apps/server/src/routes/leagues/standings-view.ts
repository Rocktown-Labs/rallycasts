import { user } from "@rallycaststv/db/schema/auth";
import {
  leagueDivision,
  leagueStanding,
  leagueTeam,
} from "@rallycaststv/db/schema/leagues";
import { asc, eq, inArray } from "drizzle-orm";

import { loadStandingsSource } from "../../lib/league/persist-standings";
import { computeSeasonStandings } from "../../lib/league/standings";
import type { ComputedStanding } from "../../lib/league/standings";
import { chunkIds, parseStandingsSort } from "./shared";
import type { Db, LeagueRecord, StandingRow } from "./shared";

/** Converts in-memory computed standings into the API StandingRow shape. */
// oxlint-disable-next-line complexity -- maps every persisted/computed standing field.
export const toStandingRows = async (
  db: Db,
  leagueId: string,
  computed: ComputedStanding[]
): Promise<StandingRow[]> => {
  const [divisions, existingStandings] = await Promise.all([
    db
      .select()
      .from(leagueDivision)
      .where(eq(leagueDivision.leagueId, leagueId))
      .orderBy(asc(leagueDivision.sortOrder)),
    db
      .select({
        id: leagueStanding.id,
        subjectId: leagueStanding.subjectId,
        subjectType: leagueStanding.subjectType,
      })
      .from(leagueStanding)
      .where(eq(leagueStanding.leagueId, leagueId)),
  ]);
  const userIds = computed
    .filter((row) => row.subjectType === "user")
    .map((row) => row.subjectId);
  const teamIds = computed
    .filter((row) => row.subjectType === "team")
    .map((row) => row.subjectId);
  const [userRows, teamRows] = await Promise.all([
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
          .select({ id: leagueTeam.id, name: leagueTeam.name })
          .from(leagueTeam)
          .where(inArray(leagueTeam.id, chunk))
      )
    ),
  ]);
  const userById = new Map(userRows.flat().map((row) => [row.id, row]));
  const teamById = new Map(teamRows.flat().map((row) => [row.id, row]));
  const divisionNameById = new Map(
    divisions.map((division) => [division.id, division.name])
  );
  const existingIdBySubject = new Map(
    existingStandings.map((row) => [
      `${row.subjectType}:${row.subjectId}`,
      row.id,
    ])
  );
  const ordered = computed.toSorted(
    (left, right) =>
      left.rank - right.rank || left.subjectId.localeCompare(right.subjectId)
  );
  // oxlint-disable-next-line complexity -- maps every persisted/computed standing field.
  return ordered.map((row) => {
    const memberUser =
      row.subjectType === "user" ? userById.get(row.subjectId) : undefined;
    const team =
      row.subjectType === "team" ? teamById.get(row.subjectId) : undefined;
    return {
      avgPointDiff: row.avgPointDiff,
      // Prefer the computed subject name so standings rows and playoff seed
      // labels show the same name for the same subject.
      displayName:
        row.displayName ||
        (row.subjectType === "user"
          ? (memberUser?.name ?? "Player")
          : (team?.name ?? "Team")),
      divisionId: row.divisionId ?? null,
      divisionName: row.divisionId
        ? (divisionNameById.get(row.divisionId) ?? null)
        : null,
      eligible: row.eligible,
      gamesLost: row.gamesLost,
      gamesWon: row.gamesWon,
      // Persisted rows keep their DB id; live-only projections use a stable
      // synthetic `subjectType:subjectId` id until the next persist.
      id:
        existingIdBySubject.get(`${row.subjectType}:${row.subjectId}`) ??
        `${row.subjectType}:${row.subjectId}`,
      image: memberUser?.image ?? null,
      ladderStep: row.ladderStep ?? null,
      lastPlayedAt: row.lastPlayedAt ? row.lastPlayedAt.toISOString() : null,
      leagueId,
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
};

export const computePreviewForActiveSession = async (
  db: Db,
  record: LeagueRecord,
  options: { voidMatchupIds?: Set<string>; sessionId?: string } = {}
): Promise<ComputedStanding[]> => {
  const { source } = await loadStandingsSource(
    db,
    record,
    options.voidMatchupIds ? { voidMatchupIds: options.voidMatchupIds } : {}
  );
  return computeSeasonStandings(source, {
    includeActiveSession: true,
    includeSessionIds: options.sessionId ? [options.sessionId] : undefined,
  });
};

export const standingsConfig = (record: LeagueRecord, manager: boolean) => {
  const sort = parseStandingsSort(record.standingsSort, record.containerType);
  const base = {
    containerType: record.containerType,
    participationGraceSessions: record.participationGraceSessions,
    participationMinPct: record.participationMinPct,
    sort,
  };
  return manager
    ? {
        ...base,
        ladderRollingCap: record.ladderRollingCap,
        ladderStepFloor: record.ladderStepFloor,
      }
    : base;
};
