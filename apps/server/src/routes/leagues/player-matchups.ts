import { createDb } from "@rallycaststv/db";
import {
  castingJob,
  organizationMember,
  video,
} from "@rallycaststv/db/schema/domain";
import {
  league,
  leagueCheckIn,
  leagueSession,
  leagueSessionMatchup,
  leagueSessionMatchupPlayer,
} from "@rallycaststv/db/schema/leagues";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Hono } from "hono";
import * as HttpStatusCodes from "stoker/http-status-codes";
import { z } from "zod";

import { createId } from "../../lib/ids";
import { getLeagueManager } from "../../lib/league/access";
import { computeWeekWindowStart } from "../../lib/league/autonomous";
import { asBatch } from "../../lib/league/persist-standings";
import type { GameScore } from "../../lib/league/scoring";
import { createNotification } from "../../lib/notifications";
import type { AppEnv } from "../../lib/types";
import { requireAuth } from "../../middleware/auth";
import { DISPUTE_WINDOW_MS, loadMatchupRows } from "./matchup-shared";
import type { MatchupRow } from "./matchup-shared";
import { queueLeagueSync } from "./response";
import { errorBody, findRosterMember, readJsonBody } from "./route-helpers";
import { chunkIds, validationFailureBody } from "./shared";
import type { Db, LeagueRecord } from "./shared";

export { DISPUTE_WINDOW_MS } from "./matchup-shared";

type SessionRecord = typeof leagueSession.$inferSelect;

const DAY_MS = 24 * 60 * 60 * 1000;
export const VIDEO_GRACE_MS = 7 * DAY_MS;

export interface PlayerMatchupSide {
  label: string | null;
  players: MatchupRow["sideA"]["players"];
  score: number | null;
  teamId: string | null;
}

export interface PlayerMatchupView {
  canDispute: boolean;
  canSchedule: boolean;
  canScore: boolean;
  castingJobId: string | null;
  dueAt: string | null;
  games: GameScore[];
  id: string;
  roundNumber: number;
  scheduledFor: string | null;
  sideA: PlayerMatchupSide;
  sideAScore: number | null;
  sideB: PlayerMatchupSide;
  sideBScore: number | null;
  status: MatchupRow["status"];
  video: { id: string; playbackId: string | null; status: string } | null;
  weekNumber: number;
  winnerSide: "a" | "b" | null;
}

export interface PlayerMatchupBoardItem extends PlayerMatchupView {
  leagueId: string;
  leagueName: string;
  joinCode: string | null;
  sessionId: string | null;
}

interface VideoSummary {
  id: string;
  muxPlaybackId: string | null;
  status: string;
}

const viewerSideOf = (
  row: MatchupRow,
  userId: string | undefined
): "a" | "b" | null => {
  if (!userId) {
    return null;
  }
  if (row.sideA.players.some((player) => player.userId === userId)) {
    return "a";
  }
  if (row.sideB.players.some((player) => player.userId === userId)) {
    return "b";
  }
  return null;
};

const sideOfPlayer = (row: MatchupRow, userId: string | null) => {
  if (!userId) {
    return null;
  }
  return viewerSideOf(row, userId);
};

export const buildPlayerMatchupView = (args: {
  isManager: boolean;
  now: number;
  row: MatchupRow;
  video: VideoSummary | null;
  viewerId: string | undefined;
  weekNumber: number;
}): PlayerMatchupView => {
  const { isManager, now, row, viewerId } = args;
  const viewerSide = viewerSideOf(row, viewerId);
  const isPlayer = viewerSide !== null;
  const open = row.status === "scheduled" || row.status === "in_progress";
  const reporterId = row.reportedByUserId ?? row.scoredByUserId;
  const reporterSide = sideOfPlayer(row, reporterId);
  const reportedAtMs = row.reportedAt ? Date.parse(row.reportedAt) : null;
  const canDispute =
    isPlayer &&
    (row.status === "completed" || row.status === "forfeit") &&
    reportedAtMs !== null &&
    now - reportedAtMs <= DISPUTE_WINDOW_MS &&
    (reporterSide === null || reporterSide !== viewerSide);
  return {
    canDispute,
    canSchedule: (isManager || isPlayer) && open,
    canScore: isManager ? row.status !== "void" : isPlayer && open,
    castingJobId: row.castingJobId,
    dueAt: row.dueAt,
    games: row.games,
    id: row.id,
    roundNumber: row.roundNumber,
    scheduledFor: row.scheduledFor,
    sideA: {
      label: row.sideA.label,
      players: row.sideA.players,
      score: row.sideA.score,
      teamId: row.sideA.teamId,
    },
    sideAScore: row.sideA.score,
    sideB: {
      label: row.sideB.label,
      players: row.sideB.players,
      score: row.sideB.score,
      teamId: row.sideB.teamId,
    },
    sideBScore: row.sideB.score,
    status: row.status,
    video: args.video
      ? {
          id: args.video.id,
          playbackId: args.video.muxPlaybackId,
          status: args.video.status,
        }
      : null,
    weekNumber: args.weekNumber,
    winnerSide: row.winnerSide,
  };
};

const loadVideoSummaries = async (
  db: Db,
  rows: MatchupRow[]
): Promise<Map<string, VideoSummary>> => {
  const ids = rows
    .map((row) => row.videoAssetId)
    .filter((id): id is string => Boolean(id));
  const map = new Map<string, VideoSummary>();
  await Promise.all(
    chunkIds(ids).map(async (chunk) => {
      const found = await db
        .select({
          id: video.id,
          muxPlaybackId: video.muxPlaybackId,
          status: video.status,
        })
        .from(video)
        .where(inArray(video.id, chunk));
      for (const item of found) {
        map.set(item.id, item);
      }
    })
  );
  return map;
};

const loadSessionMap = async (
  db: Db,
  leagueId: string
): Promise<Map<string, SessionRecord>> => {
  const sessions = await db
    .select()
    .from(leagueSession)
    .where(eq(leagueSession.leagueId, leagueId));
  return new Map(sessions.map((session) => [session.id, session]));
};

const viewRows = async (
  db: Db,
  rows: MatchupRow[],
  sessions: Map<string, SessionRecord>,
  viewerId: string | undefined,
  isManagerFor: (leagueId: string) => boolean,
  now: number
): Promise<PlayerMatchupView[]> => {
  const videos = await loadVideoSummaries(db, rows);
  return rows.map((row) =>
    buildPlayerMatchupView({
      isManager: isManagerFor(row.leagueId),
      now,
      row,
      video: row.videoAssetId ? (videos.get(row.videoAssetId) ?? null) : null,
      viewerId,
      weekNumber: sessions.get(row.sessionId)?.weekNumber ?? 0,
    })
  );
};

/**
 * Autonomous `GET /:id/matchups`: session matchups grouped by week, with the
 * player-facing fields and `can*` flags computed for the viewer.
 */
export const buildAutonomousMatchupBoard = async (
  db: Db,
  record: LeagueRecord,
  viewerId: string | undefined,
  isManager: boolean
) => {
  const [rows, sessions] = await Promise.all([
    loadMatchupRows(db, { leagueId: record.id }),
    loadSessionMap(db, record.id),
  ]);
  const now = Date.now();
  const views = await viewRows(
    db,
    rows,
    sessions,
    viewerId,
    () => isManager,
    now
  );
  const byWeek = new Map<number, PlayerMatchupView[]>();
  for (const view of views) {
    const list = byWeek.get(view.weekNumber) ?? [];
    list.push(view);
    byWeek.set(view.weekNumber, list);
  }
  const sessionByWeek = new Map<number, SessionRecord>();
  for (const weekNumber of byWeek.keys()) {
    const session = [...sessions.values()].find(
      (row) => row.weekNumber === weekNumber
    );
    if (session) {
      sessionByWeek.set(weekNumber, session);
    }
  }
  const skippedSessionIds = new Set<string>();
  if (viewerId) {
    const sessionIds = [...sessionByWeek.values()].map((session) => session.id);
    const skippedIdsByChunk = await Promise.all(
      chunkIds(sessionIds).map(async (chunk) => {
        const checkIns = await db
          .select({
            sessionId: leagueCheckIn.sessionId,
            skipJson: leagueCheckIn.skipJson,
            status: leagueCheckIn.status,
          })
          .from(leagueCheckIn)
          .where(
            and(
              eq(leagueCheckIn.userId, viewerId),
              inArray(leagueCheckIn.sessionId, chunk)
            )
          );
        return checkIns
          .filter(
            (checkIn) =>
              checkIn.status === "withdrawn" &&
              parseSkipState(checkIn.skipJson) !== null
          )
          .map((checkIn) => checkIn.sessionId);
      })
    );
    for (const sessionIdsForChunk of skippedIdsByChunk) {
      for (const sessionId of sessionIdsForChunk) {
        skippedSessionIds.add(sessionId);
      }
    }
  }
  const weeks = [...byWeek.entries()]
    .toSorted((left, right) => left[0] - right[0])
    .map(([weekNumber, matchups]) => {
      const session = sessionByWeek.get(weekNumber);
      const [due] = matchups
        .map((row) => row.dueAt)
        .filter((value): value is string => Boolean(value))
        .toSorted();
      return {
        dueAt: due ?? null,
        matchups,
        sessionId: session?.id ?? null,
        status: session?.status ?? null,
        viewerSkipped: session ? skippedSessionIds.has(session.id) : false,
        weekNumber,
      };
    });
  const matchups = views.toSorted(
    (left, right) =>
      left.weekNumber - right.weekNumber ||
      left.roundNumber - right.roundNumber ||
      left.id.localeCompare(right.id)
  );
  return { matchups, weeks };
};

const notAutonomous = () =>
  errorBody(
    "LEAGUE_NOT_AUTONOMOUS",
    "This league does not use autonomous park play"
  );

const notActive = () =>
  errorBody("LEAGUE_NOT_ACTIVE", "This league is not active");

const loadLeagueOrNull = async (
  db: Db,
  leagueId: string
): Promise<LeagueRecord | null> => {
  const [record] = await db
    .select()
    .from(league)
    .where(eq(league.id, leagueId))
    .limit(1);
  return record?.organizationId ? record : null;
};

type GuardResult =
  | { ok: true; record: LeagueRecord }
  | { body: object; ok: false; status: number };

const guardAutonomousActive = async (
  db: Db,
  leagueId: string
): Promise<GuardResult> => {
  const record = await loadLeagueOrNull(db, leagueId);
  if (!record) {
    return {
      body: errorBody("LEAGUE_NOT_FOUND", "League not found"),
      ok: false,
      status: HttpStatusCodes.NOT_FOUND,
    };
  }
  if (record.operationMode !== "autonomous") {
    return { body: notAutonomous(), ok: false, status: 409 };
  }
  if (record.status !== "active") {
    return { body: notActive(), ok: false, status: 409 };
  }
  return { ok: true, record };
};

const loadOne = async (
  db: Db,
  leagueId: string,
  matchupId: string
): Promise<MatchupRow | null> => {
  const rows = await loadMatchupRows(db, { leagueId, matchupId });
  return rows[0] ?? null;
};

const notifyUsers = async (
  db: Db,
  env: AppEnv["Bindings"],
  args: {
    actorUserId: string;
    body: string;
    entityId: string;
    href: string;
    title: string;
    userIds: string[];
  }
) => {
  const targets = [...new Set(args.userIds)].filter(
    (id) => id !== args.actorUserId
  );
  if (targets.length === 0) {
    return;
  }
  await Promise.all(
    targets.map((userId) =>
      createNotification(
        db,
        {
          actorUserId: args.actorUserId,
          body: args.body,
          entityId: args.entityId,
          entityType: "league",
          href: args.href,
          title: args.title,
          type: "league",
          userId,
        },
        env
      )
    )
  );
};

const opponentIds = (row: MatchupRow, actorUserId: string): string[] => [
  ...new Set(
    [...row.sideA.players, ...row.sideB.players]
      .map((player) => player.userId)
      .filter((id) => id !== actorUserId)
  ),
];

/** Players on the other side of the net from the actor (excludes doubles partners). */
const opposingIds = (row: MatchupRow, actorUserId: string): string[] => {
  if (row.sideA.players.some((player) => player.userId === actorUserId)) {
    return [...new Set(row.sideB.players.map((player) => player.userId))];
  }
  if (row.sideB.players.some((player) => player.userId === actorUserId)) {
    return [...new Set(row.sideA.players.map((player) => player.userId))];
  }
  return opponentIds(row, actorUserId);
};

const scheduleSchema = z.object({
  scheduledFor: z.number().int().nullable(),
});

const videoSchema = z
  .object({
    castingJobId: z.string().min(1).optional(),
    videoAssetId: z.string().min(1).optional(),
  })
  .refine(
    (value) =>
      (value.videoAssetId === undefined) !== (value.castingJobId === undefined),
    { message: "Provide exactly one of videoAssetId or castingJobId" }
  );

const disputeSchema = z.object({
  reason: z.string().trim().min(1).max(500),
});

const skipSchema = z.object({
  undo: z.boolean().optional(),
});

const weekParamsSchema = z.object({
  weekNumber: z.coerce.number().int().min(1),
});

const loadSessionForWeek = async (
  db: Db,
  leagueId: string,
  weekNumber: number
): Promise<SessionRecord | null> => {
  const [session] = await db
    .select()
    .from(leagueSession)
    .where(
      and(
        eq(leagueSession.leagueId, leagueId),
        eq(leagueSession.weekNumber, weekNumber)
      )
    )
    .orderBy(desc(leagueSession.createdAt), desc(leagueSession.sessionNumber))
    .limit(1);
  return session ?? null;
};

const toMs = (value: Date | number | null | undefined): number | null => {
  if (value === null || value === undefined) {
    return null;
  }
  return value instanceof Date ? value.getTime() : value;
};

const weekWindowOf = (
  record: LeagueRecord,
  session: SessionRecord,
  matchup: MatchupRow | null,
  now: number
) => {
  const computed = computeWeekWindowStart(
    {
      dayOfWeek: record.dayOfWeek ?? null,
      id: record.id,
      matchWindowDays: record.matchWindowDays,
      startTime: record.startTime ?? null,
      startedAt: toMs(record.startedAt),
      timeZone: record.timeZone ?? null,
    },
    session.weekNumber
  );
  const windowStart = computed ?? toMs(session.scheduledAt) ?? now;
  const dueAt = matchup?.dueAt
    ? Date.parse(matchup.dueAt)
    : windowStart + record.matchWindowDays * DAY_MS;
  return { dueAt, now, windowStart };
};

const matchupHref = (leagueId: string, matchupId: string) =>
  `/leagues/${leagueId}/matches/${matchupId}`;

const skipMatchupIds = (rows: MatchupRow[], userId: string): string[] =>
  rows.filter((row) => viewerSideOf(row, userId) !== null).map((row) => row.id);

const hasScore = (row: MatchupRow): boolean =>
  row.status === "completed" ||
  row.status === "forfeit" ||
  row.status === "disputed" ||
  row.sideA.score !== null ||
  row.sideB.score !== null;

const ownsMatchupAttachment = async (
  db: Db,
  row: MatchupRow,
  userId: string
): Promise<boolean> => {
  if (row.videoAssetId) {
    const [asset] = await db
      .select({ ownerUserId: video.ownerUserId })
      .from(video)
      .where(eq(video.id, row.videoAssetId))
      .limit(1);
    return asset?.ownerUserId === userId;
  }
  if (row.castingJobId) {
    const [job] = await db
      .select({
        casterUserId: castingJob.casterUserId,
        requesterUserId: castingJob.requesterUserId,
      })
      .from(castingJob)
      .where(eq(castingJob.id, row.castingJobId))
      .limit(1);
    return job?.requesterUserId === userId || job?.casterUserId === userId;
  }
  return true;
};

type CheckInRecord = typeof leagueCheckIn.$inferSelect;

interface SkipPriorCheckIn {
  availableFromRound: number;
  checkedInAt: number | null;
  checkedInByUserId: string | null;
  divisionId: string | null;
  late: boolean;
  method: CheckInRecord["method"];
  status: CheckInRecord["status"];
  teamId: string | null;
}

/**
 * Provenance stored on a self-withdrawn check-in so undo restores exactly the
 * prior check-in state and only the matchups this skip voided.
 */
interface SkipState {
  priorCheckIn: SkipPriorCheckIn | null;
  voided: Record<string, "scheduled" | "in_progress">;
}

const parseSkipState = (raw: string | null): SkipState | null => {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<SkipState> | null;
    if (!parsed || typeof parsed !== "object" || !parsed.voided) {
      return null;
    }
    if (typeof parsed.voided !== "object") {
      return null;
    }
    return {
      priorCheckIn: parsed.priorCheckIn ?? null,
      voided: parsed.voided,
    };
  } catch {
    return null;
  }
};

const toSkipPriorCheckIn = (
  existing: CheckInRecord | undefined
): SkipPriorCheckIn | null => {
  if (!existing) {
    return null;
  }
  // A manager-recorded withdrawal is still a real prior check-in: capture its
  // method/timestamp/actor (and withdrawn status) so undo restores it exactly
  // instead of deleting the row.
  return {
    availableFromRound: existing.availableFromRound,
    checkedInAt: existing.checkedInAt?.getTime() ?? null,
    checkedInByUserId: existing.checkedInByUserId,
    divisionId: existing.divisionId,
    late: existing.late,
    method: existing.method,
    status: existing.status,
    teamId: existing.teamId,
  };
};

export const playerMatchupsRouter = new Hono<AppEnv>()
  .get("/me/matchups", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const userId = c.var.authSession.user.id;
    const statusFilter = c.req.query("status");
    const playerRows = await db
      .select({ matchupId: leagueSessionMatchupPlayer.matchupId })
      .from(leagueSessionMatchupPlayer)
      .where(eq(leagueSessionMatchupPlayer.userId, userId))
      .orderBy(desc(leagueSessionMatchupPlayer.createdAt))
      .limit(400);
    const matchupIds = [...new Set(playerRows.map((row) => row.matchupId))];
    if (matchupIds.length === 0) {
      return c.json({ matchups: [] }, HttpStatusCodes.OK);
    }
    const matchupMeta: {
      id: string;
      leagueId: string;
      sessionId: string;
      status: MatchupRow["status"];
    }[] = [];
    for (const chunk of chunkIds(matchupIds)) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- D1 bind-safe id chunks
      const found = await db
        .select({
          id: leagueSessionMatchup.id,
          leagueId: leagueSessionMatchup.leagueId,
          sessionId: leagueSessionMatchup.sessionId,
          status: leagueSessionMatchup.status,
        })
        .from(leagueSessionMatchup)
        .where(inArray(leagueSessionMatchup.id, chunk));
      matchupMeta.push(...found);
    }
    const byLeague = new Map<string, Set<string>>();
    for (const row of matchupMeta) {
      if (row.status === "void") {
        continue;
      }
      const open = row.status === "scheduled" || row.status === "in_progress";
      if (statusFilter === "open" && !open) {
        continue;
      }
      if (statusFilter === "done" && open) {
        continue;
      }
      const set = byLeague.get(row.leagueId) ?? new Set<string>();
      set.add(row.id);
      byLeague.set(row.leagueId, set);
    }
    const leagueIds = [...byLeague.keys()];
    const leagueRowsByChunk = await Promise.all(
      chunkIds(leagueIds).map((chunk) =>
        db
          .select({
            id: league.id,
            joinCode: league.joinCode,
            name: league.name,
          })
          .from(league)
          .where(inArray(league.id, chunk))
      )
    );
    const leagueRows = leagueRowsByChunk.flat();
    const leagueName = new Map(leagueRows.map((row) => [row.id, row.name]));
    const leagueJoinCode = new Map(
      leagueRows.map((row) => [row.id, row.joinCode ?? null])
    );
    const matchupMetaById = new Map(matchupMeta.map((row) => [row.id, row]));
    const now = Date.now();
    const items: PlayerMatchupBoardItem[] = [];
    const leagueEntries = [...byLeague.entries()];
    const loaded = await Promise.all(
      leagueEntries.map(async ([leagueId, ids]) => {
        const [rows, sessions, manager] = await Promise.all([
          loadMatchupRows(db, { leagueId, matchupIds: [...ids] }),
          loadSessionMap(db, leagueId),
          getLeagueManager(db, leagueId, userId),
        ]);
        const views = await viewRows(
          db,
          rows,
          sessions,
          userId,
          () => manager.ok,
          now
        );
        return views.map((view) => ({
          ...view,
          joinCode: leagueJoinCode.get(leagueId) ?? null,
          leagueId,
          leagueName: leagueName.get(leagueId) ?? "League",
          sessionId: matchupMetaById.get(view.id)?.sessionId ?? null,
        }));
      })
    );
    for (const list of loaded) {
      items.push(...list);
    }
    items.sort(
      (left, right) =>
        (left.dueAt ?? "9999").localeCompare(right.dueAt ?? "9999") ||
        left.weekNumber - right.weekNumber ||
        left.id.localeCompare(right.id)
    );
    return c.json({ matchups: items }, HttpStatusCodes.OK);
  })
  .patch("/:id/matchups/:matchupId/schedule", requireAuth, async (c) => {
    const parsed = scheduleSchema.safeParse(await readJsonBody(c.req));
    if (!parsed.success) {
      return c.json(validationFailureBody(parsed.error.issues), 400);
    }
    const db = createDb(c.env.DB);
    const userId = c.var.authSession.user.id;
    const guard = await guardAutonomousActive(db, c.req.param("id"));
    if (!guard.ok) {
      return c.json(guard.body, guard.status as 404 | 409);
    }
    const { record } = guard;
    const row = await loadOne(db, record.id, c.req.param("matchupId"));
    if (!row) {
      return c.json(
        errorBody("MATCHUP_NOT_FOUND", "Matchup not found"),
        HttpStatusCodes.NOT_FOUND
      );
    }
    const [manager, session] = await Promise.all([
      getLeagueManager(db, record.id, userId),
      db
        .select()
        .from(leagueSession)
        .where(eq(leagueSession.id, row.sessionId))
        .limit(1)
        .then((found) => found[0] ?? null),
    ]);
    const isPlayer = viewerSideOf(row, userId) !== null;
    if (!(manager.ok || isPlayer)) {
      return c.json(
        errorBody(
          "FORBIDDEN",
          "Only a manager or a player in this matchup can schedule it"
        ),
        HttpStatusCodes.FORBIDDEN
      );
    }
    if (!session) {
      return c.json(
        errorBody("SESSION_NOT_FOUND", "Session not found"),
        HttpStatusCodes.NOT_FOUND
      );
    }
    if (row.status !== "scheduled" && row.status !== "in_progress") {
      return c.json(
        errorBody(
          "MATCHUP_NOT_SCHEDULABLE",
          "Only open matchups can be scheduled"
        ),
        HttpStatusCodes.CONFLICT
      );
    }
    const now = new Date();
    const window = weekWindowOf(record, session, row, now.getTime());
    const { scheduledFor } = parsed.data;
    if (
      scheduledFor !== null &&
      (scheduledFor < window.windowStart || scheduledFor > window.dueAt)
    ) {
      return c.json(
        errorBody(
          "SCHEDULE_OUT_OF_WINDOW",
          "Pick a time inside this week's match window",
          { dueAt: window.dueAt, windowStart: window.windowStart }
        ),
        HttpStatusCodes.UNPROCESSABLE_ENTITY
      );
    }
    const [updated] = await db
      .update(leagueSessionMatchup)
      .set({
        scheduledByUserId: userId,
        scheduledFor: scheduledFor === null ? null : new Date(scheduledFor),
        updatedAt: now,
      })
      .where(
        and(
          eq(leagueSessionMatchup.id, row.id),
          inArray(leagueSessionMatchup.status, ["scheduled", "in_progress"])
        )
      )
      .returning({ id: leagueSessionMatchup.id });
    if (!updated) {
      return c.json(
        errorBody(
          "MATCHUP_NOT_SCHEDULABLE",
          "Only open matchups can be scheduled"
        ),
        HttpStatusCodes.CONFLICT
      );
    }
    await notifyUsers(db, c.env, {
      actorUserId: userId,
      body:
        scheduledFor === null
          ? "Your matchup's scheduled time was cleared."
          : `Your matchup was scheduled for ${new Date(scheduledFor).toISOString()}.`,
      entityId: record.id,
      href: matchupHref(record.id, row.id),
      title: "Matchup time updated",
      userIds: opponentIds(row, userId),
    });
    queueLeagueSync(c, record.id);
    const fresh = (await loadOne(db, record.id, row.id)) ?? row;
    const [matchup] = await viewRows(
      db,
      [fresh],
      new Map([[session.id, session]]),
      userId,
      () => manager.ok,
      now.getTime()
    );
    return c.json({ matchup }, HttpStatusCodes.OK);
  })
  .post("/:id/matchups/:matchupId/video", requireAuth, async (c) => {
    const parsed = videoSchema.safeParse(await readJsonBody(c.req));
    if (!parsed.success) {
      return c.json(validationFailureBody(parsed.error.issues), 400);
    }
    const db = createDb(c.env.DB);
    const userId = c.var.authSession.user.id;
    const guard = await guardAutonomousActive(db, c.req.param("id"));
    if (!guard.ok) {
      return c.json(guard.body, guard.status as 404 | 409);
    }
    const { record } = guard;
    const row = await loadOne(db, record.id, c.req.param("matchupId"));
    if (!row) {
      return c.json(
        errorBody("MATCHUP_NOT_FOUND", "Matchup not found"),
        HttpStatusCodes.NOT_FOUND
      );
    }
    const manager = await getLeagueManager(db, record.id, userId);
    const isPlayer = viewerSideOf(row, userId) !== null;
    if (!(manager.ok || isPlayer)) {
      return c.json(
        errorBody(
          "FORBIDDEN",
          "Only a manager or a player in this matchup can attach video"
        ),
        HttpStatusCodes.FORBIDDEN
      );
    }
    // Replacing an existing attachment is limited to the manager or whoever
    // attached it, matching the delete rules.
    if (!manager.ok && !(await ownsMatchupAttachment(db, row, userId))) {
      return c.json(
        errorBody(
          "FORBIDDEN",
          "Only a manager or the player who attached the video can replace it"
        ),
        HttpStatusCodes.FORBIDDEN
      );
    }
    const now = new Date();
    if (row.dueAt) {
      const deadline = Date.parse(row.dueAt) + VIDEO_GRACE_MS;
      if (now.getTime() > deadline) {
        return c.json(
          errorBody(
            "VIDEO_WINDOW_CLOSED",
            "Video can only be attached until 7 days after the matchup is due",
            { deadline }
          ),
          HttpStatusCodes.CONFLICT
        );
      }
    }
    const session = await db
      .select()
      .from(leagueSession)
      .where(eq(leagueSession.id, row.sessionId))
      .limit(1)
      .then((found) => found[0] ?? null);
    let videoAssetId: string | null = null;
    let castingJobId: string | null = null;
    if (parsed.data.videoAssetId) {
      const [asset] = await db
        .select({
          id: video.id,
          ownerUserId: video.ownerUserId,
          status: video.status,
        })
        .from(video)
        .where(eq(video.id, parsed.data.videoAssetId))
        .limit(1);
      if (!asset || asset.status === "deleted") {
        return c.json(
          errorBody("VIDEO_NOT_AVAILABLE", "Video not found"),
          HttpStatusCodes.UNPROCESSABLE_ENTITY
        );
      }
      if (asset.ownerUserId !== userId) {
        return c.json(
          errorBody("VIDEO_NOT_OWNED", "You can only attach your own video"),
          HttpStatusCodes.FORBIDDEN
        );
      }
      videoAssetId = asset.id;
    } else if (parsed.data.castingJobId) {
      const [job] = await db
        .select({
          casterUserId: castingJob.casterUserId,
          id: castingJob.id,
          requesterUserId: castingJob.requesterUserId,
        })
        .from(castingJob)
        .where(eq(castingJob.id, parsed.data.castingJobId))
        .limit(1);
      if (!job) {
        return c.json(
          errorBody("CASTING_JOB_NOT_FOUND", "Casting job not found"),
          HttpStatusCodes.UNPROCESSABLE_ENTITY
        );
      }
      if (job.requesterUserId !== userId && job.casterUserId !== userId) {
        return c.json(
          errorBody(
            "CASTING_JOB_NOT_OWNED",
            "You can only attach a casting job you requested or cast"
          ),
          HttpStatusCodes.FORBIDDEN
        );
      }
      castingJobId = job.id;
    }
    await db
      .update(leagueSessionMatchup)
      .set({ castingJobId, updatedAt: now, videoAssetId })
      .where(eq(leagueSessionMatchup.id, row.id));
    const fresh = (await loadOne(db, record.id, row.id)) ?? row;
    const [matchup] = await viewRows(
      db,
      [fresh],
      session ? new Map([[session.id, session]]) : new Map(),
      userId,
      () => manager.ok,
      now.getTime()
    );
    return c.json({ matchup }, HttpStatusCodes.OK);
  })
  .delete("/:id/matchups/:matchupId/video", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const userId = c.var.authSession.user.id;
    const guard = await guardAutonomousActive(db, c.req.param("id"));
    if (!guard.ok) {
      return c.json(guard.body, guard.status as 404 | 409);
    }
    const { record } = guard;
    const row = await loadOne(db, record.id, c.req.param("matchupId"));
    if (!row) {
      return c.json(
        errorBody("MATCHUP_NOT_FOUND", "Matchup not found"),
        HttpStatusCodes.NOT_FOUND
      );
    }
    const manager = await getLeagueManager(db, record.id, userId);
    const isPlayer = viewerSideOf(row, userId) !== null;
    const isOwner = await ownsMatchupAttachment(db, row, userId);
    if (!(manager.ok || (isPlayer && isOwner))) {
      return c.json(
        errorBody(
          "FORBIDDEN",
          "Only a manager or the player who attached the video can remove it"
        ),
        HttpStatusCodes.FORBIDDEN
      );
    }
    const now = new Date();
    await db
      .update(leagueSessionMatchup)
      .set({ castingJobId: null, updatedAt: now, videoAssetId: null })
      .where(eq(leagueSessionMatchup.id, row.id));
    const fresh = (await loadOne(db, record.id, row.id)) ?? row;
    const sessions = await loadSessionMap(db, record.id);
    const [matchup] = await viewRows(
      db,
      [fresh],
      sessions,
      userId,
      () => manager.ok,
      now.getTime()
    );
    return c.json({ matchup }, HttpStatusCodes.OK);
  })
  .post("/:id/matchups/:matchupId/dispute", requireAuth, async (c) => {
    const parsed = disputeSchema.safeParse(await readJsonBody(c.req));
    if (!parsed.success) {
      return c.json(validationFailureBody(parsed.error.issues), 400);
    }
    const db = createDb(c.env.DB);
    const userId = c.var.authSession.user.id;
    const guard = await guardAutonomousActive(db, c.req.param("id"));
    if (!guard.ok) {
      return c.json(guard.body, guard.status as 404 | 409);
    }
    const { record } = guard;
    const row = await loadOne(db, record.id, c.req.param("matchupId"));
    if (!row) {
      return c.json(
        errorBody("MATCHUP_NOT_FOUND", "Matchup not found"),
        HttpStatusCodes.NOT_FOUND
      );
    }
    const viewerSide = viewerSideOf(row, userId);
    if (!viewerSide) {
      return c.json(
        errorBody(
          "FORBIDDEN",
          "Only a player in this matchup can dispute its score"
        ),
        HttpStatusCodes.FORBIDDEN
      );
    }
    if (row.status !== "completed" && row.status !== "forfeit") {
      return c.json(
        errorBody(
          "MATCHUP_NOT_DISPUTABLE",
          "Only a reported score can be disputed"
        ),
        HttpStatusCodes.CONFLICT
      );
    }
    const now = new Date();
    const reportedAtMs = row.reportedAt
      ? Date.parse(row.reportedAt)
      : Number.NaN;
    const cutoff = now.getTime() - DISPUTE_WINDOW_MS;
    if (!Number.isFinite(reportedAtMs) || reportedAtMs <= cutoff) {
      return c.json(
        errorBody(
          "DISPUTE_WINDOW_CLOSED",
          "Scores can only be disputed within 48 hours"
        ),
        HttpStatusCodes.CONFLICT
      );
    }
    const reporterId = row.reportedByUserId ?? row.scoredByUserId;
    const reporterSide = sideOfPlayer(row, reporterId);
    if (reporterSide !== null && reporterSide === viewerSide) {
      return c.json(
        errorBody(
          "CANNOT_DISPUTE_OWN_SCORE",
          "Only the other side can dispute this score"
        ),
        HttpStatusCodes.FORBIDDEN
      );
    }
    const [updated] = await db
      .update(leagueSessionMatchup)
      .set({
        disputeReason: parsed.data.reason,
        disputedByUserId: userId,
        status: "disputed",
        updatedAt: now,
      })
      .where(
        and(
          eq(leagueSessionMatchup.id, row.id),
          inArray(leagueSessionMatchup.status, ["completed", "forfeit"]),
          gt(leagueSessionMatchup.reportedAt, new Date(cutoff))
        )
      )
      .returning({ id: leagueSessionMatchup.id });
    if (!updated) {
      return c.json(
        errorBody(
          "DISPUTE_WINDOW_CLOSED",
          "Scores can only be disputed within 48 hours"
        ),
        HttpStatusCodes.CONFLICT
      );
    }
    const orgManagers = await db
      .select({ userId: organizationMember.userId })
      .from(organizationMember)
      .where(
        and(
          eq(
            organizationMember.organizationId,
            record.organizationId as string
          ),
          inArray(organizationMember.role, ["owner", "admin"])
        )
      );
    const reporterSidePlayers = reporterSide
      ? (reporterSide === "a" ? row.sideA : row.sideB).players
      : [...row.sideA.players, ...row.sideB.players];
    await notifyUsers(db, c.env, {
      actorUserId: userId,
      body: parsed.data.reason,
      entityId: record.id,
      href: matchupHref(record.id, row.id),
      title: "Matchup score disputed",
      userIds: [
        ...orgManagers.map((managerRow) => managerRow.userId),
        ...reporterSidePlayers.map((player) => player.userId),
      ],
    });
    queueLeagueSync(c, record.id);
    const fresh = (await loadOne(db, record.id, row.id)) ?? row;
    const [manager, sessions] = await Promise.all([
      getLeagueManager(db, record.id, userId),
      loadSessionMap(db, record.id),
    ]);
    const [matchup] = await viewRows(
      db,
      [fresh],
      sessions,
      userId,
      () => manager.ok,
      now.getTime()
    );
    return c.json({ matchup }, HttpStatusCodes.OK);
  })
  // oxlint-disable-next-line complexity -- Skip and undo handle both paths explicitly.
  .post("/:id/weeks/:weekNumber/skip", requireAuth, async (c) => {
    const parsedParams = weekParamsSchema.safeParse(c.req.param());
    if (!parsedParams.success) {
      return c.json(validationFailureBody(parsedParams.error.issues), 400);
    }
    const parsedBody = skipSchema.safeParse(await readJsonBody(c.req));
    if (!parsedBody.success) {
      return c.json(validationFailureBody(parsedBody.error.issues), 400);
    }
    const db = createDb(c.env.DB);
    const userId = c.var.authSession.user.id;
    const guard = await guardAutonomousActive(db, c.req.param("id"));
    if (!guard.ok) {
      return c.json(guard.body, guard.status as 404 | 409);
    }
    const { record } = guard;
    const { weekNumber } = parsedParams.data;
    const undo = parsedBody.data.undo === true;
    const session = await loadSessionForWeek(db, record.id, weekNumber);
    if (
      !session ||
      (session.status !== "active" && session.status !== "check_in")
    ) {
      return c.json(
        errorBody("WEEK_NOT_OPEN", `Week ${weekNumber} isn't open yet`),
        HttpStatusCodes.CONFLICT
      );
    }
    const member = await findRosterMember(db, record.id, userId);
    if (!member?.active) {
      return c.json(
        errorBody("NOT_ON_ROSTER", "You are not on this league's roster"),
        HttpStatusCodes.FORBIDDEN
      );
    }
    const rows = await loadMatchupRows(db, {
      leagueId: record.id,
      sessionId: session.id,
    });
    const myIds = new Set(skipMatchupIds(rows, userId));
    const myRows = rows.filter((row) => myIds.has(row.id));
    const now = new Date();
    const [existingCheckIn] = await db
      .select()
      .from(leagueCheckIn)
      .where(
        and(
          eq(leagueCheckIn.sessionId, session.id),
          eq(leagueCheckIn.userId, userId)
        )
      )
      .limit(1);
    if (!undo) {
      const existingSkip = parseSkipState(existingCheckIn?.skipJson ?? null);
      if (existingSkip) {
        // Repeating a skip is idempotent and must not clobber the provenance
        // needed by undo.
        return c.json(
          {
            skipped: true,
            undid: false,
            voidedMatchupIds: Object.keys(existingSkip.voided),
            weekNumber,
          },
          HttpStatusCodes.OK
        );
      }
      if (myRows.some(hasScore)) {
        return c.json(
          errorBody(
            "WEEK_ALREADY_SCORED",
            "You can't skip a week after a matchup has a score"
          ),
          HttpStatusCodes.CONFLICT
        );
      }
      const checkInId = createId();
      const voidable = myRows.filter(
        (row) => row.status === "scheduled" || row.status === "in_progress"
      );
      const skipState: SkipState = {
        priorCheckIn: toSkipPriorCheckIn(existingCheckIn),
        voided: Object.fromEntries(
          voidable.map((row) => [
            row.id,
            row.status === "in_progress" ? "in_progress" : "scheduled",
          ])
        ),
      };
      const skipJson = JSON.stringify(skipState);
      const statements: BatchItem<"sqlite">[] = [
        db
          .insert(leagueCheckIn)
          .values({
            availableFromRound: 0,
            checkedInAt: now,
            checkedInByUserId: userId,
            createdAt: now,
            divisionId: session.divisionId ?? null,
            id: checkInId,
            late: false,
            leagueId: record.id,
            method: "self",
            sessionId: session.id,
            skipJson,
            status: "withdrawn",
            teamId: member.teamId ?? null,
            updatedAt: now,
            userId,
          })
          .onConflictDoUpdate({
            // Keep any existing check-in provenance (including a manager's
            // withdrawal method/timestamp/actor); the skip is recorded in
            // skip_json and restored/removed from there on undo.
            set: {
              skipJson,
              status: "withdrawn",
              updatedAt: now,
            },
            target: [leagueCheckIn.sessionId, leagueCheckIn.userId],
          }),
      ];
      if (voidable.length > 0) {
        statements.push(
          db
            .update(leagueSessionMatchup)
            .set({ status: "void", updatedAt: now })
            .where(
              inArray(
                leagueSessionMatchup.id,
                voidable.map((row) => row.id)
              )
            )
        );
      }
      statements.push(
        db
          .update(leagueSession)
          .set({
            checkedInCount: sql`(select count(*) from ${leagueCheckIn} where ${leagueCheckIn.sessionId} = ${session.id} and ${leagueCheckIn.status} != 'withdrawn')`,
            updatedAt: now,
          })
          .where(eq(leagueSession.id, session.id))
      );
      await db.batch(asBatch(statements));
      await notifyUsers(db, c.env, {
        actorUserId: userId,
        body: `Your opponent skipped Week ${weekNumber}, so your matchups are off.`,
        entityId: record.id,
        href: `/leagues/${record.id}`,
        title: "Opponent skipped this week",
        userIds: myRows.flatMap((row) => opposingIds(row, userId)),
      });
      queueLeagueSync(c, record.id);
      return c.json(
        {
          skipped: true,
          undid: false,
          voidedMatchupIds: voidable.map((row) => row.id),
          weekNumber,
        },
        HttpStatusCodes.OK
      );
    }
    const window = weekWindowOf(
      record,
      session,
      myRows[0] ?? null,
      now.getTime()
    );
    if (now.getTime() >= window.dueAt) {
      return c.json(
        errorBody(
          "WEEK_CLOSED",
          "This week has closed and can no longer be undone",
          { dueAt: window.dueAt }
        ),
        HttpStatusCodes.CONFLICT
      );
    }
    if (myRows.some((row) => row.status !== "void")) {
      return c.json(
        errorBody(
          "WEEK_NOT_UNDOABLE",
          "Your matchup has already been played or restored"
        ),
        HttpStatusCodes.CONFLICT
      );
    }
    const skipState = parseSkipState(existingCheckIn?.skipJson ?? null);
    if (
      !existingCheckIn ||
      existingCheckIn.status !== "withdrawn" ||
      !skipState
    ) {
      return c.json(
        errorBody("WEEK_NOT_SKIPPED", "You haven't skipped this week"),
        HttpStatusCodes.CONFLICT
      );
    }
    // The row must still carry the provenance this skip left behind. If a
    // manager withdrew or re-recorded the check-in afterwards, don't let undo
    // overwrite or delete that manager action.
    const previous = skipState.priorCheckIn;
    const preservesSkipProvenance = previous
      ? existingCheckIn.method === previous.method &&
        (existingCheckIn.checkedInAt?.getTime() ?? null) ===
          previous.checkedInAt &&
        existingCheckIn.checkedInByUserId === previous.checkedInByUserId
      : existingCheckIn.method === "self" &&
        existingCheckIn.checkedInByUserId === userId;
    if (!preservesSkipProvenance) {
      return c.json(
        errorBody("WEEK_NOT_SKIPPED", "You haven't skipped this week"),
        HttpStatusCodes.CONFLICT
      );
    }
    // Only restore the matchups this skip voided (recorded explicitly in
    // skip_json); rows a manager voided before or after stay void.
    const rowsById = new Map(myRows.map((row) => [row.id, row]));
    const restorable = Object.entries(skipState.voided).filter(
      ([id]) => rowsById.get(id)?.status === "void"
    );
    const undoStatements: BatchItem<"sqlite">[] = [];
    if (skipState.priorCheckIn) {
      const prior = skipState.priorCheckIn;
      undoStatements.push(
        db
          .update(leagueCheckIn)
          .set({
            availableFromRound: prior.availableFromRound,
            checkedInAt:
              prior.checkedInAt === null ? null : new Date(prior.checkedInAt),
            checkedInByUserId: prior.checkedInByUserId,
            divisionId: prior.divisionId,
            late: prior.late,
            method: prior.method,
            skipJson: null,
            status: prior.status,
            teamId: prior.teamId,
            updatedAt: now,
          })
          .where(eq(leagueCheckIn.id, existingCheckIn.id))
      );
    } else {
      undoStatements.push(
        db.delete(leagueCheckIn).where(eq(leagueCheckIn.id, existingCheckIn.id))
      );
    }
    for (const [status, ids] of [
      [
        "in_progress",
        restorable
          .filter(([, prior]) => prior === "in_progress")
          .map(([id]) => id),
      ],
      [
        "scheduled",
        restorable
          .filter(([, prior]) => prior === "scheduled")
          .map(([id]) => id),
      ],
    ] as const) {
      for (const chunk of chunkIds([...ids])) {
        undoStatements.push(
          db
            .update(leagueSessionMatchup)
            .set({ status, updatedAt: now })
            .where(
              and(
                inArray(leagueSessionMatchup.id, chunk),
                eq(leagueSessionMatchup.status, "void")
              )
            )
        );
      }
    }
    undoStatements.push(
      db
        .update(leagueSession)
        .set({
          checkedInCount: sql`(select count(*) from ${leagueCheckIn} where ${leagueCheckIn.sessionId} = ${session.id} and ${leagueCheckIn.status} != 'withdrawn')`,
          updatedAt: now,
        })
        .where(eq(leagueSession.id, session.id))
    );
    await db.batch(asBatch(undoStatements));
    await notifyUsers(db, c.env, {
      actorUserId: userId,
      body: `Your opponent is back in for Week ${weekNumber}.`,
      entityId: record.id,
      href: `/leagues/${record.id}`,
      title: "Opponent is back in",
      userIds: myRows.flatMap((row) => opposingIds(row, userId)),
    });
    queueLeagueSync(c, record.id);
    return c.json(
      {
        restoredMatchupIds: restorable.map(([id]) => id),
        skipped: false,
        undid: true,
        weekNumber,
      },
      HttpStatusCodes.OK
    );
  });
