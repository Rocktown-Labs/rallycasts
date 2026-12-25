import { user } from "@rallycaststv/db/schema/auth";
import {
  leagueSessionMatchup,
  leagueSessionMatchupPlayer,
} from "@rallycaststv/db/schema/leagues";
import { and, asc, eq, inArray } from "drizzle-orm";

import { parseGamesJson } from "../../lib/league/scoring";
import type { GameScore } from "../../lib/league/scoring";
import { chunkIds } from "./shared";
import type { Db } from "./shared";

export type MatchupRecord = typeof leagueSessionMatchup.$inferSelect;
export type MatchupPlayerRecord =
  typeof leagueSessionMatchupPlayer.$inferSelect;

/** Hours a reported score stays open to a player dispute. */
export const DISPUTE_WINDOW_HOURS = 48;
export const DISPUTE_WINDOW_MS = DISPUTE_WINDOW_HOURS * 60 * 60 * 1000;

export interface MatchupPlayerSummary {
  displayName: string;
  image: string | null;
  isSub: boolean;
  subForUserId: string | null;
  userId: string;
  username: string | null;
}

export interface MatchupSideView {
  label: string | null;
  players: MatchupPlayerSummary[];
  score: number | null;
  teamId: string | null;
}

export interface MatchupRow {
  bestOf: number;
  castingJobId: string | null;
  completedAt: string | null;
  courtLabel: string | null;
  createdAt: string | null;
  disputeReason: string | null;
  disputedByUserId: string | null;
  divisionId: string | null;
  dueAt: string | null;
  games: GameScore[];
  id: string;
  leagueId: string;
  matchupType: "doubles" | "singles" | "team";
  pointTarget: number;
  poolLabel: string | null;
  reminderStage: number;
  reportedAt: string | null;
  reportedByUserId: string | null;
  roundNumber: number;
  scheduledByUserId: string | null;
  scheduledFor: string | null;
  scoredByUserId: string | null;
  sessionId: string;
  sideA: MatchupSideView;
  sideB: MatchupSideView;
  status: MatchupRecord["status"];
  updatedAt: string | null;
  videoAssetId: string | null;
  winBy: number;
  winnerSide: "a" | "b" | null;
}

const sideView = (
  matchup: MatchupRecord,
  side: "a" | "b",
  players: MatchupPlayerSummary[]
): MatchupSideView => {
  const label =
    (side === "a" ? matchup.sideALabel : matchup.sideBLabel) ??
    (players.length > 0
      ? players.map((player) => player.displayName).join(" / ")
      : null);
  return {
    label,
    players,
    score: side === "a" ? matchup.sideAScore : matchup.sideBScore,
    teamId: side === "a" ? matchup.sideATeamId : matchup.sideBTeamId,
  };
};

// oxlint-disable-next-line complexity -- One mapper keeps the matchup response shape explicit.
export const buildMatchupRow = (
  matchup: MatchupRecord,
  players: {
    player: MatchupPlayerRecord;
    displayName: string;
    image: string | null;
    username: string | null;
  }[]
): MatchupRow => {
  const toSummary = (row: (typeof players)[number]): MatchupPlayerSummary => ({
    displayName: row.displayName,
    image: row.image,
    isSub: row.player.isSub,
    subForUserId: row.player.subForUserId ?? null,
    userId: row.player.userId,
    username: row.username,
  });
  const sideOf = (side: "a" | "b") =>
    players
      .filter((row) => row.player.side === side)
      .toSorted((left, right) => left.player.slot - right.player.slot)
      .map(toSummary);
  return {
    bestOf: matchup.bestOf,
    castingJobId: matchup.castingJobId ?? null,
    completedAt: matchup.completedAt?.toISOString() ?? null,
    courtLabel: matchup.courtLabel ?? null,
    createdAt: matchup.createdAt?.toISOString() ?? null,
    disputeReason: matchup.disputeReason ?? null,
    disputedByUserId: matchup.disputedByUserId ?? null,
    divisionId: matchup.divisionId ?? null,
    dueAt: matchup.dueAt?.toISOString() ?? null,
    games: parseGamesJson(matchup.gamesJson),
    id: matchup.id,
    leagueId: matchup.leagueId,
    matchupType: matchup.matchupType,
    pointTarget: matchup.pointTarget,
    poolLabel: matchup.poolLabel ?? null,
    reminderStage: matchup.reminderStage,
    reportedAt: matchup.reportedAt?.toISOString() ?? null,
    reportedByUserId: matchup.reportedByUserId ?? null,
    roundNumber: matchup.roundNumber,
    scheduledByUserId: matchup.scheduledByUserId ?? null,
    scheduledFor: matchup.scheduledFor?.toISOString() ?? null,
    scoredByUserId: matchup.scoredByUserId ?? null,
    sessionId: matchup.sessionId,
    sideA: sideView(matchup, "a", sideOf("a")),
    sideB: sideView(matchup, "b", sideOf("b")),
    status: matchup.status,
    updatedAt: matchup.updatedAt?.toISOString() ?? null,
    videoAssetId: matchup.videoAssetId ?? null,
    winBy: matchup.winBy,
    winnerSide: matchup.winnerSide ?? null,
  };
};

/** Loads session matchups with players + user names for one league. */
const matchupOrder = (left: MatchupRecord, right: MatchupRecord) =>
  left.roundNumber - right.roundNumber ||
  (left.createdAt?.getTime() ?? 0) - (right.createdAt?.getTime() ?? 0) ||
  left.id.localeCompare(right.id);

export const loadMatchupRows = async (
  db: Db,
  args: {
    matchupId?: string;
    matchupIds?: string[];
    sessionId?: string;
    leagueId: string;
  }
): Promise<MatchupRow[]> => {
  const filters = [eq(leagueSessionMatchup.leagueId, args.leagueId)];
  if (args.matchupId) {
    filters.push(eq(leagueSessionMatchup.id, args.matchupId));
  } else if (args.sessionId) {
    filters.push(eq(leagueSessionMatchup.sessionId, args.sessionId));
  }
  const order = [
    asc(leagueSessionMatchup.roundNumber),
    asc(leagueSessionMatchup.createdAt),
    asc(leagueSessionMatchup.id),
  ];
  let matchups: MatchupRecord[];
  if (args.matchupIds) {
    if (args.matchupIds.length === 0) {
      return [];
    }
    const chunks = await Promise.all(
      chunkIds(args.matchupIds).map((chunk) =>
        db
          .select()
          .from(leagueSessionMatchup)
          .where(and(...filters, inArray(leagueSessionMatchup.id, chunk)))
          .orderBy(...order)
      )
    );
    matchups = chunks.flat().toSorted(matchupOrder);
  } else {
    matchups = await db
      .select()
      .from(leagueSessionMatchup)
      .where(and(...filters))
      .orderBy(...order);
  }
  if (matchups.length === 0) {
    return [];
  }
  const playerRows: {
    player: MatchupPlayerRecord;
    displayName: string;
    image: string | null;
    username: string | null;
  }[] = [];
  for (const chunk of chunkIds(matchups.map((row) => row.id))) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- D1 bind-safe id chunks
    const rows = await db
      .select({
        image: user.image,
        name: user.name,
        player: leagueSessionMatchupPlayer,
        username: user.username,
      })
      .from(leagueSessionMatchupPlayer)
      .innerJoin(user, eq(leagueSessionMatchupPlayer.userId, user.id))
      .where(inArray(leagueSessionMatchupPlayer.matchupId, chunk));
    for (const row of rows) {
      playerRows.push({
        displayName: row.name,
        image: row.image,
        player: row.player,
        username: row.username,
      });
    }
  }
  const playersByMatchup = new Map<string, typeof playerRows>();
  for (const row of playerRows) {
    const list = playersByMatchup.get(row.player.matchupId) ?? [];
    list.push(row);
    playersByMatchup.set(row.player.matchupId, list);
  }
  return matchups.map((matchup) =>
    buildMatchupRow(matchup, playersByMatchup.get(matchup.id) ?? [])
  );
};

export const progressOf = (rows: MatchupRow[], currentRound: number) => {
  const counted = rows.filter((row) => row.status !== "void");
  return {
    completed: counted.filter(
      (row) => row.status === "completed" || row.status === "forfeit"
    ).length,
    currentRound,
    total: counted.length,
  };
};
