import { createDb } from "@rallycaststv/db";
import { user } from "@rallycaststv/db/schema/auth";
import {
  league,
  leagueCheckIn,
  leagueRosterMember,
  leagueSession,
  leagueSessionMatchup,
  leagueSessionMatchupPlayer,
  leagueStanding,
  leagueTeam,
} from "@rallycaststv/db/schema/leagues";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { Hono } from "hono";
import type { Context } from "hono";
import * as HttpStatusCodes from "stoker/http-status-codes";
import { z } from "zod";

import { createId } from "../../lib/ids";
import { getLeagueManager } from "../../lib/league/access";
import {
  isAvailableForRound,
  selectEligibleParticipants,
  sortParticipants,
} from "../../lib/league/check-in";
import type { CheckInRecord } from "../../lib/league/check-in";
import {
  D1_SAFE_BIND_LIMIT,
  SESSION_MATCHUP_INSERT_CHUNK,
  SESSION_MATCHUP_PLAYER_INSERT_CHUNK,
} from "../../lib/league/chunks";
import { generateRound } from "../../lib/league/generators";
import {
  asBatch,
  chunkedInsertStatements,
  computeAndPersistStandings,
  parsePlanState,
} from "../../lib/league/persist-standings";
import { minimumEntrants, PRESETS } from "../../lib/league/presets";
import { groupRosterByTeam, resolveTeamSide } from "../../lib/league/roster";
import type { SquadLine } from "../../lib/league/roster";
import { scoreMatchup } from "../../lib/league/scoring";
import type {
  GeneratedMatchup,
  GeneratedSessionRound,
  MatchupType,
  Participant,
  ResolvedTeam,
} from "../../lib/league/types";
import { createNotification } from "../../lib/notifications";
import type { AppEnv } from "../../lib/types";
import { requireAuth } from "../../middleware/auth";
import {
  DISPUTE_WINDOW_HOURS,
  loadMatchupRows,
  progressOf,
} from "./matchup-shared";
import type { MatchupRow } from "./matchup-shared";
import { queueLeagueSync } from "./response";
import { accessErrorBody, errorBody, readJsonBody } from "./route-helpers";
import { findSession, toSessionRow } from "./sessions";
import {
  parseCourtLabels,
  resolveSessionFormat,
  toSessionSummary,
  validationErrorBody,
  validationFailureBody,
} from "./shared";
import type { Db, LeagueRecord, StandingRow } from "./shared";
import {
  computePreviewForActiveSession,
  toStandingRows,
} from "./standings-view";

const DAY_MS = 86_400_000;

type SessionRecord = typeof leagueSession.$inferSelect;
type MatchupPlayerRecord = typeof leagueSessionMatchupPlayer.$inferSelect;

const generateSchema = z.object({
  divisionId: z.string().min(1).optional(),
  matchupType: z.enum(["singles", "doubles"]).optional(),
  overrideRounds: z.boolean().optional(),
  poolSize: z.number().int().min(2).max(64).optional(),
  replaceRound: z.boolean().optional(),
  roundNumber: z.number().int().min(1).optional(),
  sort: z.enum(["standing", "rating", "seed"]).optional(),
});

const roundParamsSchema = z.object({
  roundNumber: z.coerce.number().int().min(1),
});

const roundCompleteSchema = z.object({ force: z.boolean().optional() });

const scoreSchema = z.object({
  forfeitWinner: z.enum(["a", "b"]).optional(),
  games: z
    .array(z.object({ a: z.number(), b: z.number() }))
    .max(9)
    .optional(),
});

const PENDING_MATCHUP_STATUSES = new Set([
  "scheduled",
  "in_progress",
  "disputed",
]);

interface RosterRow {
  active: boolean;
  createdAt: Date | null;
  displayName: string;
  divisionId: string | null;
  paymentStatus: "free" | "paid" | "pending";
  rating: number | null;
  squadLine: SquadLine;
  subForUserId: string | null;
  teamId: string | null;
  teamName: string | null;
  userId: string;
  username: string | null;
}

const toCheckInRecord = (
  row: typeof leagueCheckIn.$inferSelect
): CheckInRecord => ({
  availableFromRound: row.availableFromRound,
  checkedInAt: row.checkedInAt ?? row.createdAt ?? new Date(),
  checkedInByUserId: row.checkedInByUserId ?? null,
  late: row.late,
  method: row.method,
  status: row.status,
  userId: row.userId,
});

const scoreError = (result: {
  details?: Record<string, unknown>;
  message: string;
}) =>
  errorBody("INVALID_SCORE", result.message, {
    index:
      typeof result.details?.index === "number" ? result.details.index : null,
    reason:
      typeof result.details?.reason === "string" ? result.details.reason : null,
  });

const generationFailure = (result: {
  code: string;
  details?: Record<string, unknown>;
  message: string;
}) => {
  if (
    result.code === "NOT_ENOUGH_CHECKED_IN" ||
    result.code === "NOT_ENOUGH_PLAYERS" ||
    result.code === "NOT_ENOUGH_ELIGIBLE"
  ) {
    const available = result.details?.available ?? 0;
    return errorBody("NOT_ENOUGH_CHECKED_IN", result.message, {
      available,
      checkedIn: result.details?.checkedIn ?? available,
      minimum: result.details?.minimum ?? 0,
    });
  }
  return errorBody(result.code, result.message, result.details);
};

/** Active roster rows (newest active row per player), paid holds excluded. */
const loadPlayableRoster = async (
  db: Db,
  leagueId: string,
  divisionId?: string
): Promise<RosterRow[]> => {
  const rows = await db
    .select({
      active: leagueRosterMember.active,
      createdAt: leagueRosterMember.createdAt,
      displayName: leagueRosterMember.displayName,
      divisionId: leagueRosterMember.divisionId,
      name: user.name,
      paymentStatus: leagueRosterMember.paymentStatus,
      rating: leagueRosterMember.rating,
      squadLine: leagueRosterMember.squadLine,
      subForUserId: leagueRosterMember.subForUserId,
      teamId: leagueRosterMember.teamId,
      teamName: leagueTeam.name,
      userId: leagueRosterMember.userId,
      username: user.username,
    })
    .from(leagueRosterMember)
    .innerJoin(user, eq(leagueRosterMember.userId, user.id))
    .leftJoin(leagueTeam, eq(leagueRosterMember.teamId, leagueTeam.id))
    .where(
      and(
        eq(leagueRosterMember.leagueId, leagueId),
        eq(leagueRosterMember.active, true)
      )
    )
    .orderBy(asc(leagueRosterMember.createdAt));
  const byUser = new Map<string, RosterRow>();
  for (const row of rows) {
    if (row.paymentStatus === "pending") {
      continue;
    }
    if (divisionId && row.divisionId !== divisionId) {
      continue;
    }
    byUser.set(row.userId, {
      active: row.active,
      createdAt: row.createdAt ?? null,
      displayName: row.displayName || row.name,
      divisionId: row.divisionId ?? null,
      paymentStatus: row.paymentStatus,
      rating: row.rating ?? null,
      squadLine: row.squadLine,
      subForUserId: row.subForUserId ?? null,
      teamId: row.teamId ?? null,
      teamName: row.teamName ?? null,
      userId: row.userId,
      username: row.username ?? null,
    });
  }
  return [...byUser.values()];
};

interface GenerationContext {
  checkIns: CheckInRecord[];
  roster: RosterRow[];
  standingBySubject: Map<string, { ladderStep: number | null; rank: number }>;
  teams: (typeof leagueTeam.$inferSelect)[];
}

const loadGenerationContext = async (
  db: Db,
  record: LeagueRecord,
  session: SessionRecord,
  divisionId: string | undefined
): Promise<GenerationContext> => {
  const teamsQuery = divisionId
    ? and(
        eq(leagueTeam.leagueId, record.id),
        eq(leagueTeam.active, true),
        eq(leagueTeam.divisionId, divisionId)
      )
    : and(eq(leagueTeam.leagueId, record.id), eq(leagueTeam.active, true));
  const [roster, checkIns, standings, teams] = await Promise.all([
    loadPlayableRoster(db, record.id, divisionId),
    db
      .select()
      .from(leagueCheckIn)
      .where(eq(leagueCheckIn.sessionId, session.id)),
    db
      .select({
        ladderStep: leagueStanding.ladderStep,
        rank: leagueStanding.rank,
        subjectId: leagueStanding.subjectId,
        subjectType: leagueStanding.subjectType,
      })
      .from(leagueStanding)
      .where(eq(leagueStanding.leagueId, record.id)),
    db
      .select()
      .from(leagueTeam)
      .where(teamsQuery)
      .orderBy(asc(leagueTeam.name)),
  ]);
  return {
    checkIns: checkIns.map(toCheckInRecord),
    roster,
    standingBySubject: new Map(
      standings.map((row) => [
        `${row.subjectType}:${row.subjectId}`,
        { ladderStep: row.ladderStep ?? null, rank: row.rank },
      ])
    ),
    teams,
  };
};

const buildIndividualField = (args: {
  context: GenerationContext;
  divisionId: string | undefined;
  matchupType: MatchupType;
  minimum: number;
  record: LeagueRecord;
  roundNumber: number;
  sort: "standing" | "rating" | "seed";
}):
  | { ok: true; participants: Participant[] }
  | { error: object; ok: false } => {
  const { context, record } = args;
  const snapshot = new Map<
    string,
    { ladderStep: number | null; standingRank: number | null }
  >();
  for (const member of context.roster) {
    const standing = context.standingBySubject.get(`user:${member.userId}`);
    snapshot.set(member.userId, {
      ladderStep: standing?.ladderStep ?? null,
      standingRank: standing?.rank ?? null,
    });
  }
  const selected = selectEligibleParticipants({
    checkInMode: record.checkInMode,
    checkIns: context.checkIns,
    ...(args.divisionId ? { divisionId: args.divisionId } : {}),
    matchupType: args.matchupType,
    minimum: args.minimum,
    roster: context.roster.map((member) => ({
      active: member.active,
      displayName: member.displayName,
      divisionId: member.divisionId,
      rating: member.rating,
      teamId: member.teamId,
      teamName: member.teamName,
      userId: member.userId,
      username: member.username,
    })),
    roundNumber: args.roundNumber,
    snapshot,
  });
  if (!selected.ok) {
    return { error: generationFailure(selected), ok: false };
  }
  const sorted = sortParticipants(
    selected.value,
    args.sort === "seed" ? "name" : args.sort,
    record.containerType
  );
  return {
    ok: true,
    participants: sorted.map((participant, index) => ({
      ...participant,
      seedIndex: index,
    })),
  };
};

const buildTeamField = (args: {
  context: GenerationContext;
  matchupType: MatchupType;
  record: LeagueRecord;
  roundNumber: number;
}): { ok: true; teams: ResolvedTeam[] } | { error: object; ok: false } => {
  const { context, record } = args;
  const checkInByUser = new Map(
    context.checkIns.map((row) => [row.userId, row])
  );
  const available = (userId: string): boolean => {
    const row = checkInByUser.get(userId);
    if (record.checkInMode) {
      return Boolean(row && isAvailableForRound(row, args.roundNumber));
    }
    return row?.status !== "sitting_out" && row?.status !== "withdrawn";
  };
  const groups = groupRosterByTeam(
    context.roster.map((member) => ({
      active: member.active,
      displayName: member.displayName,
      rating: member.rating,
      squadLine: member.squadLine,
      subForUserId: member.subForUserId,
      teamId: member.teamId,
      userId: member.userId,
    }))
  );
  const requiredPlayers = args.matchupType === "singles" ? 1 : 2;
  const resolved: ResolvedTeam[] = [];
  for (const team of context.teams) {
    const group = groups.get(team.id) ?? { starters: [], subs: [] };
    const side = resolveTeamSide({
      available,
      requiredPlayers,
      starters: group.starters,
      subs: group.subs,
      teamId: team.id,
      teamName: team.name,
    });
    if (!side.ok) {
      continue;
    }
    const standing = context.standingBySubject.get(`team:${team.id}`);
    resolved.push({
      name: team.name,
      rating: team.skill ?? null,
      seedRank: standing?.rank ?? null,
      slots: side.value,
      teamId: team.id,
    });
  }
  if (resolved.length < 2) {
    return {
      error: errorBody(
        "NOT_ENOUGH_CHECKED_IN",
        "At least 2 available teams are needed.",
        { available: resolved.length, checkedIn: resolved.length, minimum: 2 }
      ),
      ok: false,
    };
  }
  return { ok: true, teams: resolved };
};

interface MatchupInsertPayload {
  matchupRows: (typeof leagueSessionMatchup.$inferInsert)[];
  playerRows: (typeof leagueSessionMatchupPlayer.$inferInsert)[];
}

const buildRoundInserts = (args: {
  divisionId: string | null;
  dueAt: Date | null;
  generated: GeneratedMatchup[];
  now: Date;
  record: LeagueRecord;
  session: SessionRecord;
}): MatchupInsertPayload => {
  const { generated, now, record, session } = args;
  const matchupRows: MatchupInsertPayload["matchupRows"] = [];
  const playerRows: MatchupInsertPayload["playerRows"] = [];
  for (const matchup of generated) {
    const matchupId = createId();
    matchupRows.push({
      bestOf: record.bestOf,
      castingJobId: null,
      completedAt: null,
      courtLabel: matchup.courtLabel ?? null,
      createdAt: now,
      disputeReason: null,
      disputedByUserId: null,
      divisionId: args.divisionId,
      dueAt: args.dueAt,
      gamesJson: null,
      id: matchupId,
      leagueId: record.id,
      matchupType: matchup.matchupType,
      pointTarget: record.pointTarget,
      poolLabel: matchup.poolLabel ?? null,
      reminderSentAt: null,
      reminderStage: 0,
      reportedAt: null,
      reportedByUserId: null,
      roundNumber: matchup.roundNumber,
      scheduledByUserId: null,
      scheduledFor: null,
      scoredByUserId: null,
      sessionId: session.id,
      sideALabel: matchup.sideALabel,
      sideAScore: null,
      sideATeamId: matchup.sideA.find((slot) => slot.teamId)?.teamId ?? null,
      sideBLabel: matchup.sideBLabel,
      sideBScore: null,
      sideBTeamId: matchup.sideB.find((slot) => slot.teamId)?.teamId ?? null,
      startedAt: null,
      status: "scheduled",
      updatedAt: now,
      videoAssetId: null,
      winBy: record.winBy,
      winnerSide: null,
    });
    for (const [side, slots] of [
      ["a", matchup.sideA],
      ["b", matchup.sideB],
    ] as const) {
      for (const [slotIndex, slot] of slots.entries()) {
        playerRows.push({
          createdAt: now,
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
  return { matchupRows, playerRows };
};

const sessionDueAt = async (
  db: Db,
  record: LeagueRecord,
  session: SessionRecord
): Promise<Date> => {
  const [row] = await db
    .select({ dueAt: leagueSessionMatchup.dueAt })
    .from(leagueSessionMatchup)
    .where(
      and(
        eq(leagueSessionMatchup.sessionId, session.id),
        ne(leagueSessionMatchup.status, "void")
      )
    )
    .orderBy(asc(leagueSessionMatchup.createdAt))
    .limit(1);
  return (
    row?.dueAt ??
    new Date(session.scheduledAt.getTime() + record.matchWindowDays * DAY_MS)
  );
};

const previewFor = async (
  db: Db,
  record: LeagueRecord,
  sessionId: string
): Promise<StandingRow[]> => {
  const computed = await computePreviewForActiveSession(db, record, {
    sessionId,
  });
  return toStandingRows(db, record.id, computed);
};

const roundGenerated = (roundNumber: number) =>
  errorBody(
    "ROUND_ALREADY_GENERATED",
    `Round ${roundNumber} has already been generated`,
    { roundNumber }
  );

const scoreInputOf = (
  input: z.infer<typeof scoreSchema>
): { games?: { a: number; b: number }[]; forfeitWinner?: "a" | "b" } => ({
  ...(input.games === undefined ? {} : { games: input.games }),
  ...(input.forfeitWinner === undefined
    ? {}
    : { forfeitWinner: input.forfeitWinner }),
});

const notifyOpponents = async (
  c: Context<AppEnv>,
  args: {
    actorUserId: string;
    autonomous: boolean;
    leagueId: string;
    matchupId: string;
    playerRows: MatchupPlayerRecord[];
  }
) => {
  const actorSides = new Set(
    args.playerRows
      .filter((row) => row.userId === args.actorUserId)
      .map((row) => row.side)
  );
  const targets = [
    ...new Set(
      args.playerRows
        .filter((row) => !actorSides.has(row.side))
        .map((row) => row.userId)
    ),
  ];
  if (targets.length === 0) {
    return;
  }
  const db = createDb(c.env.DB);
  await Promise.all(
    targets.map((userId) =>
      createNotification(
        db,
        {
          actorUserId: args.actorUserId,
          body: args.autonomous
            ? `Confirm the score or dispute it within ${DISPUTE_WINDOW_HOURS} hours.`
            : "A player posted the score for this matchup.",
          entityId: args.leagueId,
          entityType: "league",
          href: `/leagues/${args.leagueId}/matches/${args.matchupId}`,
          title: args.autonomous
            ? "Score posted — confirm or dispute"
            : "Score posted",
          type: "league",
          userId,
        },
        c.env
      )
    )
  );
};

export const gameDayRouter = new Hono<AppEnv>()
  .get("/:id/sessions/:sessionId/matchups", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const access = await getLeagueManager(
      db,
      c.req.param("id"),
      c.var.authSession.user.id
    );
    if (!access.ok) {
      return c.json(accessErrorBody(access), access.status);
    }
    const session = await findSession(
      db,
      access.league.id,
      c.req.param("sessionId")
    );
    if (!session) {
      return c.json(
        errorBody("SESSION_NOT_FOUND", "Session not found"),
        HttpStatusCodes.NOT_FOUND
      );
    }
    const rows = await loadMatchupRows(db, {
      leagueId: access.league.id,
      sessionId: session.id,
    });
    const byRound = new Map<number, MatchupRow[]>();
    for (const row of rows) {
      const list = byRound.get(row.roundNumber) ?? [];
      list.push(row);
      byRound.set(row.roundNumber, list);
    }
    const rounds = [...byRound.entries()]
      .toSorted((left, right) => left[0] - right[0])
      .map(([roundNumber, matchups]) => ({ matchups, roundNumber }));
    return c.json(
      {
        progress: progressOf(rows, session.currentRound),
        rounds,
        session: toSessionSummary(session),
      },
      HttpStatusCodes.OK
    );
  })
  .post(
    "/:id/sessions/:sessionId/matchups/generate",
    requireAuth,
    // oxlint-disable-next-line complexity -- Round generation checks every validation branch explicitly.
    async (c) => {
      const parsed = generateSchema.safeParse(await readJsonBody(c.req));
      if (!parsed.success) {
        return c.json(validationFailureBody(parsed.error.issues), 400);
      }
      const input = parsed.data;
      const db = createDb(c.env.DB);
      const access = await getLeagueManager(
        db,
        c.req.param("id"),
        c.var.authSession.user.id
      );
      if (!access.ok) {
        return c.json(accessErrorBody(access), access.status);
      }
      const record = access.league;
      const session = await findSession(
        db,
        record.id,
        c.req.param("sessionId")
      );
      if (!session) {
        return c.json(
          errorBody("SESSION_NOT_FOUND", "Session not found"),
          HttpStatusCodes.NOT_FOUND
        );
      }
      if (session.status !== "active") {
        return c.json(
          errorBody("SESSION_NOT_ACTIVE", "This session is closed", {
            status: session.status,
          }),
          HttpStatusCodes.CONFLICT
        );
      }
      if (
        input.divisionId &&
        session.divisionId &&
        input.divisionId !== session.divisionId
      ) {
        return c.json(
          errorBody(
            "DIVISION_MISMATCH",
            "This session is scoped to a different division",
            { divisionId: session.divisionId }
          ),
          HttpStatusCodes.UNPROCESSABLE_ENTITY
        );
      }
      const effectiveDivisionId = session.divisionId ?? input.divisionId;
      const roundNumber = input.roundNumber ?? session.currentRound + 1;
      if (roundNumber !== session.currentRound + 1) {
        return c.json(
          errorBody(
            "ROUND_OUT_OF_ORDER",
            `Generate round ${session.currentRound + 1} next`,
            { currentRound: session.currentRound, roundNumber }
          ),
          HttpStatusCodes.CONFLICT
        );
      }
      if (
        roundNumber > record.roundsPerNight &&
        input.overrideRounds !== true
      ) {
        return c.json(
          errorBody(
            "ROUNDS_EXHAUSTED",
            "This session has reached its configured rounds",
            { roundsPerNight: record.roundsPerNight }
          ),
          HttpStatusCodes.UNPROCESSABLE_ENTITY
        );
      }
      const existing = await db
        .select({
          id: leagueSessionMatchup.id,
          status: leagueSessionMatchup.status,
        })
        .from(leagueSessionMatchup)
        .where(
          and(
            eq(leagueSessionMatchup.sessionId, session.id),
            eq(leagueSessionMatchup.roundNumber, roundNumber)
          )
        );
      if (existing.length > 0 && input.replaceRound !== true) {
        return c.json(roundGenerated(roundNumber), 409);
      }
      const completed = existing.filter(
        (row) =>
          row.status === "completed" ||
          row.status === "forfeit" ||
          row.status === "disputed"
      );
      if (completed.length > 0) {
        return c.json(
          errorBody(
            "ROUND_HAS_COMPLETED_MATCHES",
            "Void the completed or disputed matchups before replacing this round",
            { matchupIds: completed.map((row) => row.id), roundNumber }
          ),
          HttpStatusCodes.CONFLICT
        );
      }
      const sessionFormat =
        session.sessionFormat ?? resolveSessionFormat(record);
      const usesTeams = PRESETS[sessionFormat].requiresTeams === true;
      const effectiveMatchupType: MatchupType =
        input.matchupType ??
        (record.matchupType === "team" ? "doubles" : record.matchupType);
      const context = await loadGenerationContext(
        db,
        record,
        session,
        effectiveDivisionId
      );
      const individualMinimum = Math.max(
        1,
        Math.min(minimumEntrants(effectiveMatchupType), record.maxUnits)
      );
      let participants: Participant[] = [];
      let teams: ResolvedTeam[] = [];
      if (usesTeams) {
        const field = buildTeamField({
          context,
          matchupType: effectiveMatchupType,
          record,
          roundNumber,
        });
        if (!field.ok) {
          return c.json(field.error, HttpStatusCodes.UNPROCESSABLE_ENTITY);
        }
        ({ teams } = field);
      } else {
        const field = buildIndividualField({
          context,
          divisionId: effectiveDivisionId,
          matchupType: effectiveMatchupType,
          minimum: individualMinimum,
          record,
          roundNumber,
          sort: input.sort ?? "standing",
        });
        if (!field.ok) {
          return c.json(field.error, HttpStatusCodes.UNPROCESSABLE_ENTITY);
        }
        ({ participants } = field);
      }
      const generated = generateRound({
        ladderStepFloor: record.ladderStepFloor,
        league: {
          courtLabels: session.courtLabelsJson
            ? parseCourtLabels(session.courtLabelsJson)
            : parseCourtLabels(record.courtLabelsJson),
          id: record.id,
          matchupType: effectiveMatchupType,
          maxUnits: record.maxUnits,
          poolSize: input.poolSize ?? record.poolSize,
          roundsPerNight:
            input.overrideRounds === true
              ? Math.max(record.roundsPerNight, roundNumber)
              : record.roundsPerNight,
          sessionFormat,
        },
        participants: usesTeams ? [] : participants,
        previousState: parsePlanState(session.planJson),
        roundNumber,
        seed: session.id,
        seedSource: input.sort ?? "standing",
        sessionNumber: session.sessionNumber,
        ...(usesTeams ? { teams } : {}),
      });
      if (!generated.ok) {
        const body = generationFailure(generated);
        return c.json(body, HttpStatusCodes.UNPROCESSABLE_ENTITY);
      }
      const now = new Date();
      const dueAt =
        record.operationMode === "autonomous"
          ? await sessionDueAt(db, record, session)
          : null;
      const payload = buildRoundInserts({
        divisionId: effectiveDivisionId ?? null,
        dueAt,
        generated: generated.value.matchups,
        now,
        record,
        session,
      });
      const statements: unknown[] = [];
      if (existing.length > 0) {
        statements.push(
          db
            .delete(leagueSessionMatchup)
            .where(
              and(
                eq(leagueSessionMatchup.sessionId, session.id),
                eq(leagueSessionMatchup.roundNumber, roundNumber)
              )
            )
        );
      }
      statements.push(
        ...chunkedInsertStatements(
          db,
          leagueSessionMatchup,
          payload.matchupRows,
          SESSION_MATCHUP_INSERT_CHUNK
        ),
        ...chunkedInsertStatements(
          db,
          leagueSessionMatchupPlayer,
          payload.playerRows,
          SESSION_MATCHUP_PLAYER_INSERT_CHUNK
        ),
        db
          .update(leagueSession)
          .set({
            planJson: JSON.stringify(generated.value.planState),
            roundCount: sql`max(${leagueSession.roundCount}, ${roundNumber})`,
            updatedAt: now,
          })
          .where(eq(leagueSession.id, session.id))
      );
      await db.batch(asBatch(statements));
      if (record.operationMode === "autonomous") {
        queueLeagueSync(c, record.id);
      }
      const rows = await loadMatchupRows(db, {
        leagueId: record.id,
        sessionId: session.id,
      });
      const round = roundResult(generated.value, rows, roundNumber);
      return c.json(round, HttpStatusCodes.CREATED);
    }
  )
  .post(
    "/:id/sessions/:sessionId/rounds/:roundNumber/complete",
    requireAuth,
    async (c) => {
      const parsed = roundParamsSchema.safeParse(c.req.param());
      if (!parsed.success) {
        return c.json(validationFailureBody(parsed.error.issues), 400);
      }
      const parsedBody = roundCompleteSchema.safeParse(
        await readJsonBody(c.req)
      );
      if (!parsedBody.success) {
        return c.json(validationFailureBody(parsedBody.error.issues), 400);
      }
      const db = createDb(c.env.DB);
      const access = await getLeagueManager(
        db,
        c.req.param("id"),
        c.var.authSession.user.id
      );
      if (!access.ok) {
        return c.json(accessErrorBody(access), access.status);
      }
      const record = access.league;
      const session = await findSession(
        db,
        record.id,
        c.req.param("sessionId")
      );
      if (!session) {
        return c.json(
          errorBody("SESSION_NOT_FOUND", "Session not found"),
          HttpStatusCodes.NOT_FOUND
        );
      }
      if (session.status !== "active") {
        return c.json(
          errorBody("SESSION_NOT_ACTIVE", "This session is closed", {
            status: session.status,
          }),
          HttpStatusCodes.CONFLICT
        );
      }
      const { roundNumber } = parsed.data;
      const rows = await db
        .select({
          id: leagueSessionMatchup.id,
          status: leagueSessionMatchup.status,
        })
        .from(leagueSessionMatchup)
        .where(
          and(
            eq(leagueSessionMatchup.sessionId, session.id),
            eq(leagueSessionMatchup.roundNumber, roundNumber)
          )
        );
      if (rows.length === 0) {
        return c.json(
          errorBody(
            "ROUND_EMPTY",
            `Round ${roundNumber} has no matchups to complete`,
            { roundNumber }
          ),
          HttpStatusCodes.CONFLICT
        );
      }
      const pending = rows.filter((row) =>
        PENDING_MATCHUP_STATUSES.has(row.status)
      );
      if (pending.length > 0 && parsedBody.data.force !== true) {
        return c.json(
          errorBody(
            "ROUND_HAS_PENDING_MATCHUPS",
            "Finish or void the remaining matchups, or complete with force",
            { pendingMatchupIds: pending.map((row) => row.id) }
          ),
          HttpStatusCodes.CONFLICT
        );
      }
      const now = new Date();
      const statements: unknown[] = [];
      if (pending.length > 0) {
        const voidChunk = D1_SAFE_BIND_LIMIT - 2;
        const pendingIds = pending.map((row) => row.id);
        for (let index = 0; index < pendingIds.length; index += voidChunk) {
          statements.push(
            db
              .update(leagueSessionMatchup)
              .set({
                completedAt: null,
                disputeReason: null,
                disputedByUserId: null,
                gamesJson: null,
                sideAScore: null,
                sideBScore: null,
                status: "void",
                updatedAt: now,
                winnerSide: null,
              })
              .where(
                inArray(
                  leagueSessionMatchup.id,
                  pendingIds.slice(index, index + voidChunk)
                )
              )
          );
        }
      }
      statements.push(
        db
          .update(leagueSession)
          .set({
            currentRound: sql`max(${leagueSession.currentRound}, ${roundNumber})`,
            updatedAt: now,
          })
          .where(eq(leagueSession.id, session.id))
      );
      await db.batch(asBatch(statements));
      if (record.operationMode === "autonomous") {
        queueLeagueSync(c, record.id);
      }
      const [fresh] = await db
        .select()
        .from(leagueSession)
        .where(eq(leagueSession.id, session.id))
        .limit(1);
      const standingsPreview = await previewFor(db, record, session.id);
      return c.json(
        {
          session: toSessionRow(fresh ?? session, now),
          standingsPreview,
        },
        HttpStatusCodes.OK
      );
    }
  )
  .patch(
    "/:id/sessions/:sessionId/matchups/:matchupId/score",
    requireAuth,
    // oxlint-disable-next-line complexity -- Scoring covers manager and participant paths explicitly.
    async (c) => {
      const parsed = scoreSchema.safeParse(await readJsonBody(c.req));
      if (!parsed.success) {
        return c.json(validationFailureBody(parsed.error.issues), 400);
      }
      const input = parsed.data;
      const hasGames = input.games !== undefined;
      const hasForfeit = input.forfeitWinner !== undefined;
      if (hasGames === hasForfeit) {
        return c.json(
          validationErrorBody("Provide exactly one of games or forfeitWinner"),
          HttpStatusCodes.UNPROCESSABLE_ENTITY
        );
      }
      const db = createDb(c.env.DB);
      const userId = c.var.authSession.user.id;
      const [record] = await db
        .select()
        .from(league)
        .where(eq(league.id, c.req.param("id")))
        .limit(1);
      if (!record) {
        return c.json(
          errorBody("LEAGUE_NOT_FOUND", "League not found"),
          HttpStatusCodes.NOT_FOUND
        );
      }
      const session = await findSession(
        db,
        record.id,
        c.req.param("sessionId")
      );
      if (!session) {
        return c.json(
          errorBody("SESSION_NOT_FOUND", "Session not found"),
          HttpStatusCodes.NOT_FOUND
        );
      }
      const [matchup] = await db
        .select()
        .from(leagueSessionMatchup)
        .where(
          and(
            eq(leagueSessionMatchup.id, c.req.param("matchupId")),
            eq(leagueSessionMatchup.leagueId, record.id),
            eq(leagueSessionMatchup.sessionId, session.id)
          )
        )
        .limit(1);
      if (!matchup) {
        return c.json(
          errorBody("MATCHUP_NOT_FOUND", "Matchup not found"),
          HttpStatusCodes.NOT_FOUND
        );
      }
      const [managerCheck, playerRows] = await Promise.all([
        getLeagueManager(db, record.id, userId),
        db
          .select()
          .from(leagueSessionMatchupPlayer)
          .where(eq(leagueSessionMatchupPlayer.matchupId, matchup.id)),
      ]);
      const manager = managerCheck.ok;
      const isParticipant = playerRows.some((row) => row.userId === userId);
      if (!manager && !isParticipant) {
        return c.json(
          errorBody(
            "FORBIDDEN",
            "Only a manager or a player in this matchup can score it"
          ),
          HttpStatusCodes.FORBIDDEN
        );
      }
      if (matchup.status === "void") {
        return c.json(
          errorBody("MATCHUP_VOID", "This matchup was voided"),
          HttpStatusCodes.CONFLICT
        );
      }
      if (
        !manager &&
        (matchup.status === "scheduled" || matchup.status === "in_progress") &&
        session.status !== "active"
      ) {
        return c.json(
          errorBody("SESSION_NOT_ACTIVE", "This session is closed", {
            status: session.status,
          }),
          HttpStatusCodes.CONFLICT
        );
      }
      if (
        !manager &&
        matchup.status !== "scheduled" &&
        matchup.status !== "in_progress"
      ) {
        if (matchup.status === "disputed") {
          return c.json(
            errorBody(
              "MATCHUP_DISPUTED",
              "This score is disputed; a manager must resolve it"
            ),
            HttpStatusCodes.CONFLICT
          );
        }
        if (record.operationMode === "autonomous") {
          return c.json(
            errorBody(
              "ALREADY_SCORED",
              "This matchup is already scored; dispute it instead"
            ),
            HttpStatusCodes.CONFLICT
          );
        }
        return c.json(
          errorBody(
            "FORBIDDEN",
            "Completed matchups can only be edited by a manager"
          ),
          HttpStatusCodes.FORBIDDEN
        );
      }
      const scored = scoreMatchup(scoreInputOf(input), {
        bestOf: matchup.bestOf as 1 | 3 | 5,
        pointTarget: matchup.pointTarget,
        winBy: matchup.winBy,
      });
      if (!scored.ok) {
        return c.json(scoreError(scored), HttpStatusCodes.UNPROCESSABLE_ENTITY);
      }
      const { value } = scored;
      const now = new Date();
      const playerReported = !manager;
      const updateValues = {
        completedAt: now,
        disputeReason: manager ? null : matchup.disputeReason,
        disputedByUserId: manager ? null : matchup.disputedByUserId,
        gamesJson: JSON.stringify(value.games),
        reportedAt: playerReported ? now : null,
        reportedByUserId: playerReported ? userId : null,
        scoredByUserId: userId,
        sideAScore: value.pointsA,
        sideBScore: value.pointsB,
        status: value.status,
        updatedAt: now,
        winnerSide: value.winnerSide,
      };
      let where = and(
        eq(leagueSessionMatchup.id, matchup.id),
        inArray(leagueSessionMatchup.status, ["scheduled", "in_progress"])
      );
      if (manager) {
        where = and(
          eq(leagueSessionMatchup.id, matchup.id),
          ne(leagueSessionMatchup.status, "void")
        );
      }
      const [updated] = await db
        .update(leagueSessionMatchup)
        .set(updateValues)
        .where(where)
        .returning();
      if (!updated) {
        const [fresh] = await db
          .select({ status: leagueSessionMatchup.status })
          .from(leagueSessionMatchup)
          .where(eq(leagueSessionMatchup.id, matchup.id))
          .limit(1);
        return c.json(
          errorBody(
            fresh?.status === "void" ? "MATCHUP_VOID" : "ALREADY_SCORED",
            fresh?.status === "void"
              ? "This matchup was voided"
              : "This matchup is already scored; dispute it instead"
          ),
          HttpStatusCodes.CONFLICT
        );
      }
      if (session.status === "completed") {
        // Post-completion edits change source rows after the session closed;
        // refresh the persisted snapshot so public standings don't stay stale.
        await computeAndPersistStandings(db, record);
      }
      if (record.operationMode === "autonomous") {
        queueLeagueSync(c, record.id);
      }
      if (playerReported) {
        await notifyOpponents(c, {
          actorUserId: userId,
          autonomous: record.operationMode === "autonomous",
          leagueId: record.id,
          matchupId: matchup.id,
          playerRows,
        });
      }
      const rows = await loadMatchupRows(db, {
        leagueId: record.id,
        sessionId: session.id,
      });
      const standingsPreview = await previewFor(db, record, session.id);
      return c.json(
        {
          matchup: rows.find((row) => row.id === matchup.id) ?? null,
          progress: progressOf(rows, session.currentRound),
          standingsPreview,
        },
        HttpStatusCodes.OK
      );
    }
  )
  .delete(
    "/:id/sessions/:sessionId/matchups/:matchupId",
    requireAuth,
    async (c) => {
      const db = createDb(c.env.DB);
      const access = await getLeagueManager(
        db,
        c.req.param("id"),
        c.var.authSession.user.id
      );
      if (!access.ok) {
        return c.json(accessErrorBody(access), access.status);
      }
      const record = access.league;
      const session = await findSession(
        db,
        record.id,
        c.req.param("sessionId")
      );
      if (!session) {
        return c.json(
          errorBody("SESSION_NOT_FOUND", "Session not found"),
          HttpStatusCodes.NOT_FOUND
        );
      }
      const [matchup] = await db
        .select()
        .from(leagueSessionMatchup)
        .where(
          and(
            eq(leagueSessionMatchup.id, c.req.param("matchupId")),
            eq(leagueSessionMatchup.leagueId, record.id),
            eq(leagueSessionMatchup.sessionId, session.id)
          )
        )
        .limit(1);
      if (!matchup) {
        return c.json(
          errorBody("MATCHUP_NOT_FOUND", "Matchup not found"),
          HttpStatusCodes.NOT_FOUND
        );
      }
      if (matchup.status === "void") {
        return c.json(
          { matchupId: matchup.id, status: "void" },
          HttpStatusCodes.OK
        );
      }
      if (matchup.status === "scheduled" || matchup.status === "in_progress") {
        await db
          .delete(leagueSessionMatchup)
          .where(eq(leagueSessionMatchup.id, matchup.id));
        if (record.operationMode === "autonomous") {
          queueLeagueSync(c, record.id);
        }
        return c.json(
          { matchupId: matchup.id, status: "deleted" },
          HttpStatusCodes.OK
        );
      }
      const force = c.req.query("force");
      const forced = force === "1" || force === "true";
      if (!forced) {
        return c.json(
          errorBody(
            "MATCHUP_COMPLETED",
            "Completed matchups can only be voided with force=1"
          ),
          HttpStatusCodes.CONFLICT
        );
      }
      const now = new Date();
      await db
        .update(leagueSessionMatchup)
        .set({
          completedAt: null,
          disputeReason: null,
          disputedByUserId: null,
          gamesJson: null,
          sideAScore: null,
          sideBScore: null,
          status: "void",
          updatedAt: now,
          winnerSide: null,
        })
        .where(eq(leagueSessionMatchup.id, matchup.id));
      if (session.status === "completed") {
        // Force-voiding a completed matchup after its session closed must
        // refresh the persisted standings snapshot used by public reads.
        await computeAndPersistStandings(db, record);
      }
      if (record.operationMode === "autonomous") {
        queueLeagueSync(c, record.id);
      }
      return c.json(
        { matchupId: matchup.id, status: "void" },
        HttpStatusCodes.OK
      );
    }
  );

const roundResult = (
  generated: GeneratedSessionRound,
  rows: MatchupRow[],
  roundNumber: number
) => ({
  byes: generated.byes,
  matchups: rows.filter((row) => row.roundNumber === roundNumber),
  planStateSaved: true,
  roundNumber,
});
