import { zValidator } from "@hono/zod-validator";
import { createDb } from "@rallycaststv/db";
import { user } from "@rallycaststv/db/schema/auth";
import { organization } from "@rallycaststv/db/schema/domain";
import {
  league,
  leagueCheckIn,
  leagueRosterMember,
  leagueSession,
  leagueSessionMatchup,
  leagueStanding,
  leagueTeam,
} from "@rallycaststv/db/schema/leagues";
import { and, asc, count, eq, inArray, max, ne, sql } from "drizzle-orm";
import { Hono } from "hono";
import * as HttpStatusCodes from "stoker/http-status-codes";
import { z } from "zod";

import { createId } from "../../lib/ids";
import { getLeagueManager } from "../../lib/league/access";
import {
  applyBackIn,
  applyPlayNow,
  applySitOut,
  buildCheckInRecord,
  checkInTokenWindow,
  generateCheckInToken,
  isCheckInTokenValid,
  sortParticipants,
  summarizeCheckIn,
} from "../../lib/league/check-in";
import type { CheckInRecord, CheckInSummary } from "../../lib/league/check-in";
import { LEAGUE_SESSION_INSERT_CHUNK } from "../../lib/league/chunks";
import {
  asBatch,
  chunkedInsertStatements,
  completeLeagueSession,
} from "../../lib/league/persist-standings";
import { SESSION_FORMATS } from "../../lib/league/presets";
import { generateSessionTimestamps } from "../../lib/league/session-state";
import { formatZonedDateKey } from "../../lib/league/time-zone";
import type { CheckInMethod, CheckInStatus } from "../../lib/league/types";
import type { AppEnv } from "../../lib/types";
import { optionalAuth, requireAuth } from "../../middleware/auth";
import {
  accessErrorBody,
  divisionNotFound,
  errorBody,
  findDivision,
  findRosterMember,
  readJsonBody,
} from "./route-helpers";
import {
  listNextSessions,
  listStandings,
  toLeagueSummary,
  toSessionSummary,
  validationErrorBody,
  validationHook,
} from "./shared";
import type { Db, LeagueRecord, SessionSummary } from "./shared";

type SessionRecord = typeof leagueSession.$inferSelect;
type CheckInRow = typeof leagueCheckIn.$inferSelect;

const MAX_COURT_LABELS = 50;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/u;
const TIME_KEY = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;
const rosterStatusFor = (
  member: { active: boolean } | null
): "active" | "inactive" | "none" => {
  if (!member) {
    return "none";
  }
  return member.active ? "active" : "inactive";
};
const OPEN_SESSION_STATUSES = new Set(["scheduled", "check_in", "active"]);
const COMPLETED_MATCHUP_STATUSES = ["completed", "forfeit"] as const;

const courtLabelsSchema = z
  .array(z.string().trim().min(1).max(40))
  .min(1)
  .max(MAX_COURT_LABELS);

const createSessionSchema = z.object({
  courtLabels: courtLabelsSchema.optional(),
  divisionId: z.string().min(1).nullable().optional(),
  scheduledAt: z.iso.datetime({ offset: true }),
  sessionFormat: z.enum(SESSION_FORMATS).nullable().optional(),
  title: z.string().trim().min(1).max(120).nullable().optional(),
});

const generateSessionsSchema = z.object({
  count: z.number().int().min(1).max(90),
  courtLabels: courtLabelsSchema.optional(),
  dayOfWeek: z.number().int().min(0).max(6).optional(),
  divisionId: z.string().min(1).nullable().optional(),
  sessionFormat: z.enum(SESSION_FORMATS).nullable().optional(),
  skipDates: z.array(z.string().regex(DATE_KEY)).max(90).optional(),
  startAt: z.iso.datetime({ offset: true }),
  startTime: z.string().regex(TIME_KEY).optional(),
});

const updateSessionSchema = z.object({
  courtLabels: courtLabelsSchema.optional(),
  divisionId: z.string().min(1).nullable().optional(),
  scheduledAt: z.iso.datetime({ offset: true }).optional(),
  sessionFormat: z.enum(SESSION_FORMATS).nullable().optional(),
  status: z.enum(["scheduled", "check_in", "cancelled"]).optional(),
  title: z.string().trim().min(1).max(120).nullable().optional(),
});

const listSessionsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  status: z
    .enum(["scheduled", "check_in", "active", "completed", "cancelled"])
    .optional(),
});

const endSessionQuerySchema = z.object({
  force: z.enum(["0", "1", "true", "false"]).optional(),
});

const tokenSchema = z.object({ rotate: z.boolean().optional() });

const playerCheckInSchema = z.object({
  source: z.enum(["qr", "link"]).optional(),
});

const deskQuerySchema = z.object({
  divisionId: z.string().min(1).optional(),
  sort: z.enum(["standing", "rating", "name"]).optional(),
});

const deskCheckInSchema = z.object({
  late: z.boolean().optional(),
  status: z.enum(["checked_in", "sitting_out"]).optional(),
  userId: z.string().trim().min(1),
});

const deskUpdateSchema = z.object({
  availableFromRound: z.number().int().min(0).optional(),
  playNow: z.boolean().optional(),
  sitOutNextRound: z.boolean().optional(),
  status: z.enum(["checked_in", "sitting_out", "withdrawn"]).optional(),
});

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

export interface SessionRow extends SessionSummary {
  checkInTokenActive: boolean;
  checkInTokenExpiresAt: string | null;
  endedAt: string | null;
  startedAt: string | null;
}

export const toSessionRow = (
  session: SessionRecord,
  now = new Date()
): SessionRow => ({
  ...toSessionSummary(session),
  checkInTokenActive: Boolean(
    session.checkInToken &&
    session.checkInTokenExpiresAt &&
    session.checkInTokenExpiresAt.getTime() > now.getTime()
  ),
  checkInTokenExpiresAt: session.checkInTokenExpiresAt?.toISOString() ?? null,
  endedAt: session.endedAt?.toISOString() ?? null,
  startedAt: session.startedAt?.toISOString() ?? null,
});

const toCheckInRecord = (row: CheckInRow): CheckInRecord => ({
  availableFromRound: row.availableFromRound,
  checkedInAt: row.checkedInAt ?? row.createdAt,
  checkedInByUserId: row.checkedInByUserId ?? null,
  late: row.late,
  method: row.method,
  status: row.status,
  userId: row.userId,
});

const toCheckInBody = (record: CheckInRecord) => ({
  availableFromRound: record.availableFromRound,
  checkedInAt: record.checkedInAt.toISOString(),
  late: record.late,
  method: record.method,
  status: record.status,
  userId: record.userId,
});

const sessionNotFound = () =>
  errorBody("SESSION_NOT_FOUND", "Session not found");

const sessionNotActive = (status: string) =>
  errorBody("SESSION_NOT_ACTIVE", "This session is closed", { status });

const invalidTransition = (from: string, to: string) =>
  errorBody(
    "INVALID_STATUS_TRANSITION",
    `A ${from} session can't move to ${to}`,
    { from, to }
  );

const hasCompletedMatches = () =>
  errorBody(
    "SESSION_HAS_COMPLETED_MATCHES",
    "This session has completed matches"
  );

const isTruthyFlag = (value: unknown) =>
  value === true || value === "1" || value === "true";

// ---------------------------------------------------------------------------
// Data helpers
// ---------------------------------------------------------------------------

export const findSession = async (
  db: Db,
  leagueId: string,
  sessionId: string
) => {
  const [row] = await db
    .select()
    .from(leagueSession)
    .where(
      and(eq(leagueSession.id, sessionId), eq(leagueSession.leagueId, leagueId))
    )
    .limit(1);
  return row ?? null;
};

const countCompletedMatchups = async (db: Db, sessionId: string) => {
  const [row] = await db
    .select({ value: count() })
    .from(leagueSessionMatchup)
    .where(
      and(
        eq(leagueSessionMatchup.sessionId, sessionId),
        inArray(leagueSessionMatchup.status, [...COMPLETED_MATCHUP_STATUSES])
      )
    );
  return row?.value ?? 0;
};

const weekNumberFor = (record: LeagueRecord, sessionNumber: number) =>
  record.containerType === "ladder"
    ? sessionNumber
    : Math.min(sessionNumber, record.seasonWeeks);

const maxSessionNumber = async (db: Db, leagueId: string) => {
  const [row] = await db
    .select({ value: max(leagueSession.sessionNumber) })
    .from(leagueSession)
    .where(eq(leagueSession.leagueId, leagueId));
  return row?.value ?? 0;
};

/** Keeps `league_session.checked_in_count` in step with the rows. */
const refreshCheckedInCount = (db: Db, sessionId: string, now: Date) =>
  db
    .update(leagueSession)
    .set({
      checkedInCount: sql`(select count(*) from ${leagueCheckIn} where ${leagueCheckIn.sessionId} = ${sessionId} and ${leagueCheckIn.status} != 'withdrawn')`,
      updatedAt: now,
    })
    .where(eq(leagueSession.id, sessionId));

const upsertCheckIn = (
  db: Db,
  args: {
    record: LeagueRecord;
    session: SessionRecord;
    checkIn: CheckInRecord;
    member: { divisionId: string | null; teamId: string | null };
    now: Date;
  }
) => {
  const { checkIn, now } = args;
  const values = {
    availableFromRound: checkIn.availableFromRound,
    checkedInAt: checkIn.checkedInAt,
    checkedInByUserId: checkIn.checkedInByUserId,
    late: checkIn.late,
    method: checkIn.method,
    status: checkIn.status,
  };
  return db
    .insert(leagueCheckIn)
    .values({
      ...values,
      createdAt: now,
      divisionId: args.member.divisionId,
      id: createId(),
      leagueId: args.record.id,
      sessionId: args.session.id,
      teamId: args.member.teamId,
      updatedAt: now,
      userId: checkIn.userId,
    })
    .onConflictDoUpdate({
      set: {
        ...values,
        divisionId: args.member.divisionId,
        teamId: args.member.teamId,
        updatedAt: now,
      },
      target: [leagueCheckIn.sessionId, leagueCheckIn.userId],
    });
};

const writeCheckIn = async (
  db: Db,
  args: {
    record: LeagueRecord;
    session: SessionRecord;
    checkIn: CheckInRecord;
    member: { divisionId: string | null; teamId: string | null };
  }
) => {
  const now = new Date();
  await db.batch(
    asBatch([
      upsertCheckIn(db, { ...args, now }),
      refreshCheckedInCount(db, args.session.id, now),
    ])
  );
};

const findCheckIn = async (db: Db, sessionId: string, userId: string) => {
  const [row] = await db
    .select()
    .from(leagueCheckIn)
    .where(
      and(
        eq(leagueCheckIn.sessionId, sessionId),
        eq(leagueCheckIn.userId, userId)
      )
    )
    .limit(1);
  return row ?? null;
};

/** Desk fields derived from a player's check-in row (or its absence). */
const checkInFields = (checkIn: CheckInRow | undefined) => {
  if (!checkIn) {
    return {
      availableFromRound: 0,
      checkedIn: false,
      checkedInAt: null,
      late: false,
      method: null,
      status: "not_checked_in" as const,
    };
  }
  return {
    availableFromRound: checkIn.availableFromRound,
    checkedIn: checkIn.status !== "withdrawn",
    checkedInAt: (checkIn.checkedInAt ?? checkIn.createdAt).toISOString(),
    late: checkIn.late,
    method: checkIn.method,
    status: checkIn.status,
  };
};

interface ParticipantRow {
  availableFromRound: number;
  checkedIn: boolean;
  checkedInAt: string | null;
  displayName: string;
  divisionId: string | null;
  image: string | null;
  ladderStep: number | null;
  late: boolean;
  method: CheckInMethod | null;
  rating: number | null;
  standingRank: number | null;
  status: CheckInStatus | "not_checked_in";
  teamId: string | null;
  teamName: string | null;
  userId: string;
  username: string | null;
}

/** Roster + check-ins + standings for the desk, sorted, with counts. */
const loadDesk = async (
  db: Db,
  args: {
    record: LeagueRecord;
    session: SessionRecord;
    sort?: "standing" | "rating" | "name";
    divisionId?: string;
  }
): Promise<{
  counts: CheckInSummary["counts"];
  participants: ParticipantRow[];
}> => {
  const { record, session } = args;
  const [members, checkIns, standings] = await Promise.all([
    db
      .select({
        active: leagueRosterMember.active,
        displayName: leagueRosterMember.displayName,
        divisionId: leagueRosterMember.divisionId,
        image: user.image,
        name: user.name,
        rating: leagueRosterMember.rating,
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
          eq(leagueRosterMember.leagueId, record.id),
          eq(leagueRosterMember.active, true)
        )
      )
      .orderBy(asc(leagueRosterMember.createdAt)),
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
  ]);
  const scoped = args.divisionId
    ? members.filter((member) => member.divisionId === args.divisionId)
    : members;
  // One roster row per player (the newest active one wins).
  const byUser = new Map(scoped.map((member) => [member.userId, member]));
  const roster = [...byUser.values()];
  const checkInByUser = new Map(checkIns.map((row) => [row.userId, row]));
  const standingByKey = new Map(
    standings.map((row) => [`${row.subjectType}:${row.subjectId}`, row])
  );
  const summary = summarizeCheckIn({
    checkInMode: record.checkInMode,
    checkIns: checkIns
      .filter((row) => byUser.has(row.userId))
      .map(toCheckInRecord),
    nextRound: session.currentRound + 1,
    roster: roster.map((member) => ({ active: true, userId: member.userId })),
  });
  const rows: ParticipantRow[] = roster.map((member) => {
    const checkIn = checkInByUser.get(member.userId);
    const standing =
      standingByKey.get(`user:${member.userId}`) ??
      (member.teamId ? standingByKey.get(`team:${member.teamId}`) : undefined);
    return {
      ...checkInFields(checkIn),
      displayName: member.displayName || member.name,
      divisionId: member.divisionId ?? null,
      image: member.image ?? null,
      ladderStep: standing?.ladderStep ?? null,
      rating: member.rating ?? null,
      standingRank: standing?.rank ?? null,
      teamId: member.teamId ?? null,
      teamName: member.teamName ?? null,
      userId: member.userId,
      username: member.username ?? null,
    };
  });
  return {
    counts: summary.counts,
    participants: sortParticipants(
      rows,
      args.sort ?? "standing",
      record.containerType
    ),
  };
};

const sessionByToken = async (db: Db, token: string) => {
  const [row] = await db
    .select({ league, session: leagueSession })
    .from(leagueSession)
    .innerJoin(league, eq(leagueSession.leagueId, league.id))
    .where(eq(leagueSession.checkInToken, token))
    .limit(1);
  return row ?? null;
};

/** Maps a token check to a 404/410 body, or null when it's usable. */
const tokenFailure = (
  session: SessionRecord,
  now: Date,
  enforceOpen: boolean
): { body: ReturnType<typeof errorBody>; status: 404 | 409 | 410 } | null => {
  const result = isCheckInTokenValid({
    expiresAt: session.checkInTokenExpiresAt,
    now,
    opensAt: enforceOpen ? session.checkInOpensAt : null,
    token: session.checkInToken,
  });
  if (result.ok) {
    return null;
  }
  if (result.code === "CHECK_IN_TOKEN_EXPIRED") {
    return {
      body: errorBody(result.code, result.message, result.details),
      status: 410,
    };
  }
  if (result.details?.reason === "NOT_OPEN") {
    return {
      body: errorBody("CHECK_IN_NOT_OPEN", result.message, {
        opensAt: result.details.opensAt,
      }),
      status: 409,
    };
  }
  return {
    body: errorBody("CHECK_IN_TOKEN_INVALID", result.message),
    status: 404,
  };
};

const resolveDivision = async (
  db: Db,
  leagueId: string,
  divisionId: string | null | undefined
) => {
  if (!divisionId) {
    return { divisionId, ok: true as const };
  }
  const division = await findDivision(db, leagueId, divisionId);
  return division
    ? { divisionId: division.id, ok: true as const }
    : { ok: false as const };
};

// ---------------------------------------------------------------------------
// Router. Static `/check-in/:token` routes first so `:id` never captures them.
// ---------------------------------------------------------------------------

type UpdateSessionInput = z.infer<typeof updateSessionSchema>;

/** Organizers may only toggle scheduled/check_in or cancel an untouched session. */
const checkSessionTransition = async (
  db: Db,
  session: SessionRecord,
  next: UpdateSessionInput["status"]
) => {
  if (session.status === "completed" || session.status === "cancelled") {
    return invalidTransition(session.status, next ?? session.status);
  }
  if (!next || next === session.status) {
    return null;
  }
  const allowed =
    next === "cancelled" ||
    (session.status === "scheduled" && next === "check_in") ||
    (session.status === "check_in" && next === "scheduled");
  if (!allowed) {
    return invalidTransition(session.status, next);
  }
  if (
    next === "cancelled" &&
    (await countCompletedMatchups(db, session.id)) > 0
  ) {
    return hasCompletedMatches();
  }
  return null;
};

const sessionPatchValues = (
  input: UpdateSessionInput,
  divisionId: string | null | undefined
) => ({
  ...(input.courtLabels
    ? { courtLabelsJson: JSON.stringify(input.courtLabels) }
    : {}),
  ...(divisionId === undefined ? {} : { divisionId }),
  ...(input.scheduledAt ? { scheduledAt: new Date(input.scheduledAt) } : {}),
  ...(input.sessionFormat === undefined
    ? {}
    : { sessionFormat: input.sessionFormat }),
  ...(input.status ? { status: input.status } : {}),
  // Cancelling revokes the QR, same as DELETE.
  ...(input.status === "cancelled"
    ? { checkInOpensAt: null, checkInToken: null, checkInTokenExpiresAt: null }
    : {}),
  ...(input.title === undefined ? {} : { title: input.title }),
  updatedAt: new Date(),
});

export const sessionsRouter = new Hono<AppEnv>()
  .get("/check-in/:token", optionalAuth, async (c) => {
    const db = createDb(c.env.DB);
    const found = await sessionByToken(db, c.req.param("token"));
    if (!found) {
      return c.json(
        errorBody("CHECK_IN_TOKEN_INVALID", "This check-in link isn't valid."),
        HttpStatusCodes.NOT_FOUND
      );
    }
    const { league: record, session } = found;
    const failure = tokenFailure(session, new Date(), false);
    if (failure) {
      return c.json(failure.body, failure.status);
    }
    const viewerId = c.var.authSession?.user.id ?? null;
    const [org, member, checkIn] = await Promise.all([
      record.organizationId
        ? db
            .select({ slug: organization.slug })
            .from(organization)
            .where(eq(organization.id, record.organizationId))
            .limit(1)
        : Promise.resolve([]),
      viewerId ? findRosterMember(db, record.id, viewerId) : null,
      viewerId ? findCheckIn(db, session.id, viewerId) : null,
    ]);
    return c.json(
      {
        expiresAt: session.checkInTokenExpiresAt?.toISOString() ?? null,
        league: {
          bestOf: record.bestOf,
          containerType: record.containerType,
          id: record.id,
          matchupType: record.matchupType,
          name: record.name,
          organizationSlug: org[0]?.slug ?? null,
          pointTarget: record.pointTarget,
          sessionFormat: session.sessionFormat ?? record.sessionFormat ?? null,
          timeZone: record.timeZone,
          winBy: record.winBy,
        },
        opensAt: session.checkInOpensAt?.toISOString() ?? null,
        session: {
          checkedInCount: session.checkedInCount,
          currentRound: session.currentRound,
          id: session.id,
          scheduledAt: session.scheduledAt.toISOString(),
          sessionNumber: session.sessionNumber,
          status: session.status,
          title: session.title ?? null,
        },
        viewer: {
          authenticated: viewerId !== null,
          checkIn: checkIn ? toCheckInBody(toCheckInRecord(checkIn)) : null,
          rosterStatus: rosterStatusFor(member),
          userId: viewerId,
        },
      },
      HttpStatusCodes.OK
    );
  })
  .post("/check-in/:token", requireAuth, async (c) => {
    const parsed = playerCheckInSchema.safeParse(await readJsonBody(c.req));
    if (!parsed.success) {
      return c.json(
        validationErrorBody("Invalid check-in request"),
        HttpStatusCodes.BAD_REQUEST
      );
    }
    const db = createDb(c.env.DB);
    const found = await sessionByToken(db, c.req.param("token"));
    if (!found) {
      return c.json(
        errorBody("CHECK_IN_TOKEN_INVALID", "This check-in link isn't valid."),
        HttpStatusCodes.NOT_FOUND
      );
    }
    const { league: record, session } = found;
    if (!OPEN_SESSION_STATUSES.has(session.status)) {
      return c.json(sessionNotActive(session.status), HttpStatusCodes.CONFLICT);
    }
    const now = new Date();
    const failure = tokenFailure(session, now, true);
    if (failure) {
      return c.json(failure.body, failure.status);
    }
    const userId = c.var.authSession.user.id;
    const member = await findRosterMember(db, record.id, userId);
    if (!member?.active) {
      return c.json(
        errorBody("NOT_ON_ROSTER", "You aren't on this league's roster yet"),
        HttpStatusCodes.FORBIDDEN
      );
    }
    const existing = await findCheckIn(db, session.id, userId);
    const built = buildCheckInRecord({
      checkedInByUserId: userId,
      existing: existing ? toCheckInRecord(existing) : null,
      method: parsed.data.source ?? "qr",
      now,
      session,
      userId,
    });
    if (!built.ok) {
      return c.json(
        errorBody(built.code, built.message, built.details),
        HttpStatusCodes.CONFLICT
      );
    }
    // A repeat scan never rewrites late / availableFromRound.
    if (!existing || existing.status === "withdrawn") {
      await writeCheckIn(db, { checkIn: built.value, member, record, session });
    }
    return c.json({ checkIn: toCheckInBody(built.value) }, HttpStatusCodes.OK);
  })

  // ---- Session CRUD --------------------------------------------------------
  .get(
    "/:id/sessions",
    requireAuth,
    zValidator("query", listSessionsQuerySchema, validationHook),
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
      const query = c.req.valid("query");
      const [rows, next] = await Promise.all([
        db
          .select()
          .from(leagueSession)
          .where(
            query.status
              ? and(
                  eq(leagueSession.leagueId, access.league.id),
                  eq(leagueSession.status, query.status)
                )
              : eq(leagueSession.leagueId, access.league.id)
          )
          .orderBy(
            asc(leagueSession.scheduledAt),
            asc(leagueSession.sessionNumber)
          )
          .limit(query.limit ?? 200),
        listNextSessions(db, [access.league.id]),
      ]);
      const now = new Date();
      return c.json(
        {
          nextSession: next.get(access.league.id) ?? null,
          sessions: rows.map((row) => toSessionRow(row, now)),
        },
        HttpStatusCodes.OK
      );
    }
  )
  .post(
    "/:id/sessions",
    requireAuth,
    zValidator("json", createSessionSchema, validationHook),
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
      const input = c.req.valid("json");
      const division = await resolveDivision(db, record.id, input.divisionId);
      if (!division.ok) {
        return c.json(divisionNotFound(), HttpStatusCodes.NOT_FOUND);
      }
      const sessionNumber = (await maxSessionNumber(db, record.id)) + 1;
      const now = new Date();
      const [session] = await db
        .insert(leagueSession)
        .values({
          courtLabelsJson: input.courtLabels
            ? JSON.stringify(input.courtLabels)
            : record.courtLabelsJson,
          createdAt: now,
          divisionId: division.divisionId ?? null,
          id: createId(),
          leagueId: record.id,
          planJson: null,
          scheduledAt: new Date(input.scheduledAt),
          sessionFormat: input.sessionFormat ?? null,
          sessionNumber,
          status: "scheduled",
          title: input.title ?? null,
          updatedAt: now,
          weekNumber: weekNumberFor(record, sessionNumber),
        })
        .returning();
      if (!session) {
        throw new Error("Session insert returned no row");
      }
      return c.json(
        { session: toSessionRow(session) },
        HttpStatusCodes.CREATED
      );
    }
  )
  .post(
    "/:id/sessions/generate",
    requireAuth,
    zValidator("json", generateSessionsSchema, validationHook),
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
      const input = c.req.valid("json");
      const division = await resolveDivision(db, record.id, input.divisionId);
      if (!division.ok) {
        return c.json(divisionNotFound(), HttpStatusCodes.NOT_FOUND);
      }
      const divisionId = division.divisionId ?? null;
      const timestamps = generateSessionTimestamps({
        count: input.count,
        dayOfWeek: input.dayOfWeek ?? record.dayOfWeek ?? undefined,
        skipDates: input.skipDates,
        startAt: new Date(input.startAt),
        startTime: input.startTime ?? record.startTime ?? undefined,
        timeZone: record.timeZone,
      });
      const existing = await db
        .select({
          divisionId: leagueSession.divisionId,
          scheduledAt: leagueSession.scheduledAt,
          sessionNumber: leagueSession.sessionNumber,
        })
        .from(leagueSession)
        .where(
          and(
            eq(leagueSession.leagueId, record.id),
            ne(leagueSession.status, "cancelled")
          )
        );
      const taken = new Set(
        existing
          .filter((row) => (row.divisionId ?? null) === divisionId)
          .map((row) => row.scheduledAt.getTime())
      );
      const skipped: { reason: "EXISTS"; scheduledAt: string; date: string }[] =
        [];
      const fresh: Date[] = [];
      for (const at of timestamps) {
        if (taken.has(at.getTime())) {
          skipped.push({
            date: formatZonedDateKey(at.getTime(), record.timeZone),
            reason: "EXISTS",
            scheduledAt: at.toISOString(),
          });
        } else {
          fresh.push(at);
        }
      }
      let nextNumber = (await maxSessionNumber(db, record.id)) + 1;
      const now = new Date();
      const courtLabelsJson = input.courtLabels
        ? JSON.stringify(input.courtLabels)
        : record.courtLabelsJson;
      // Every row carries all 21 columns so each chunk binds the same width.
      const rows = fresh.map((scheduledAt) => {
        const sessionNumber = nextNumber;
        nextNumber += 1;
        return {
          checkInOpensAt: null,
          checkInToken: null,
          checkInTokenExpiresAt: null,
          checkedInCount: 0,
          courtLabelsJson,
          createdAt: now,
          currentRound: 0,
          divisionId,
          endedAt: null,
          id: createId(),
          leagueId: record.id,
          planJson: null,
          roundCount: 0,
          scheduledAt,
          sessionFormat: input.sessionFormat ?? null,
          sessionNumber,
          startedAt: null,
          status: "scheduled" as const,
          title: null,
          updatedAt: now,
          weekNumber: weekNumberFor(record, sessionNumber),
        };
      });
      if (rows.length > 0) {
        await db.batch(
          asBatch(
            chunkedInsertStatements(
              db,
              leagueSession,
              rows,
              LEAGUE_SESSION_INSERT_CHUNK
            )
          )
        );
      }
      const created =
        rows.length > 0
          ? await db
              .select()
              .from(leagueSession)
              .where(
                inArray(
                  leagueSession.id,
                  rows.map((row) => row.id)
                )
              )
              .orderBy(asc(leagueSession.sessionNumber))
          : [];
      return c.json(
        { sessions: created.map((row) => toSessionRow(row, now)), skipped },
        HttpStatusCodes.CREATED
      );
    }
  )
  .patch(
    "/:id/sessions/:sessionId",
    requireAuth,
    zValidator("json", updateSessionSchema, validationHook),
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
        return c.json(sessionNotFound(), HttpStatusCodes.NOT_FOUND);
      }
      const input = c.req.valid("json");
      const blocked = await checkSessionTransition(db, session, input.status);
      if (blocked) {
        return c.json(blocked, HttpStatusCodes.CONFLICT);
      }
      const division = await resolveDivision(db, record.id, input.divisionId);
      if (!division.ok) {
        return c.json(divisionNotFound(), HttpStatusCodes.NOT_FOUND);
      }
      const [updated] = await db
        .update(leagueSession)
        .set(sessionPatchValues(input, division.divisionId))
        .where(eq(leagueSession.id, session.id))
        .returning();
      return c.json(
        { session: toSessionRow(updated ?? session) },
        HttpStatusCodes.OK
      );
    }
  )
  .delete("/:id/sessions/:sessionId", requireAuth, async (c) => {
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
      return c.json(sessionNotFound(), HttpStatusCodes.NOT_FOUND);
    }
    if ((await countCompletedMatchups(db, session.id)) > 0) {
      return c.json(hasCompletedMatches(), HttpStatusCodes.CONFLICT);
    }
    if (session.status === "completed") {
      return c.json(
        invalidTransition(session.status, "cancelled"),
        HttpStatusCodes.CONFLICT
      );
    }
    const [matchups, checkIns] = await Promise.all([
      db
        .select({ value: count() })
        .from(leagueSessionMatchup)
        .where(eq(leagueSessionMatchup.sessionId, session.id)),
      db
        .select({ value: count() })
        .from(leagueCheckIn)
        .where(eq(leagueCheckIn.sessionId, session.id)),
    ]);
    const untouched =
      session.status === "scheduled" &&
      (matchups[0]?.value ?? 0) === 0 &&
      (checkIns[0]?.value ?? 0) === 0;
    if (untouched) {
      await db.delete(leagueSession).where(eq(leagueSession.id, session.id));
      return c.json({ deleted: true }, HttpStatusCodes.OK);
    }
    const now = new Date();
    const [cancelled] = await db
      .update(leagueSession)
      .set({
        checkInToken: null,
        checkInTokenExpiresAt: null,
        status: "cancelled",
        updatedAt: now,
      })
      .where(eq(leagueSession.id, session.id))
      .returning();
    return c.json(
      { deleted: false, session: toSessionRow(cancelled ?? session, now) },
      HttpStatusCodes.OK
    );
  })

  // ---- Lifecycle -----------------------------------------------------------
  .post("/:id/sessions/:sessionId/start", requireAuth, async (c) => {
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
    const session = await findSession(db, record.id, c.req.param("sessionId"));
    if (!session) {
      return c.json(sessionNotFound(), HttpStatusCodes.NOT_FOUND);
    }
    if (session.status === "active") {
      return c.json(
        { league: toLeagueSummary(record), session: toSessionRow(session) },
        HttpStatusCodes.OK
      );
    }
    if (session.status !== "scheduled" && session.status !== "check_in") {
      return c.json(
        invalidTransition(session.status, "active"),
        HttpStatusCodes.CONFLICT
      );
    }
    const now = new Date();
    const statements: unknown[] = [
      db
        .update(leagueSession)
        .set({ startedAt: now, status: "active", updatedAt: now })
        .where(eq(leagueSession.id, session.id))
        .returning(),
    ];
    if (record.status === "recruiting" || record.status === "drafting") {
      statements.push(
        db
          .update(league)
          .set({
            currentWeek: sql`max(${league.currentWeek}, ${session.weekNumber})`,
            startedAt: sql`coalesce(${league.startedAt}, ${now.getTime()})`,
            status: "active",
            updatedAt: now,
          })
          .where(eq(league.id, record.id))
      );
    }
    const [[started]] = (await db.batch(asBatch(statements))) as unknown as [
      SessionRecord[],
    ];
    const [fresh] = await db
      .select()
      .from(league)
      .where(eq(league.id, record.id))
      .limit(1);
    return c.json(
      {
        league: toLeagueSummary(fresh ?? record),
        session: toSessionRow(started ?? session, now),
      },
      HttpStatusCodes.OK
    );
  })
  .post(
    "/:id/sessions/:sessionId/:action{complete|end}",
    requireAuth,
    zValidator("query", endSessionQuerySchema, validationHook),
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
        return c.json(sessionNotFound(), HttpStatusCodes.NOT_FOUND);
      }
      const body = (await readJsonBody(c.req)) as { force?: unknown };
      const force =
        isTruthyFlag(body.force) || isTruthyFlag(c.req.valid("query").force);
      const result = await completeLeagueSession(db, {
        actorUserId: c.var.authSession.user.id,
        force,
        record,
        session,
      });
      if (!result.ok) {
        return c.json(
          errorBody(result.code, result.message, result.details),
          result.status
        );
      }
      return c.json(
        {
          ladderMoves: result.ladderMoves,
          session: toSessionRow(result.session),
          standings: await listStandings(db, record.id),
        },
        HttpStatusCodes.OK
      );
    }
  )

  // ---- Check-in token ------------------------------------------------------
  .post("/:id/sessions/:sessionId/check-in-token", requireAuth, async (c) => {
    const parsed = tokenSchema.safeParse(await readJsonBody(c.req));
    if (!parsed.success) {
      return c.json(
        validationErrorBody("Invalid token request"),
        HttpStatusCodes.BAD_REQUEST
      );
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
    const session = await findSession(db, record.id, c.req.param("sessionId"));
    if (!session) {
      return c.json(sessionNotFound(), HttpStatusCodes.NOT_FOUND);
    }
    if (!OPEN_SESSION_STATUSES.has(session.status)) {
      return c.json(sessionNotActive(session.status), HttpStatusCodes.CONFLICT);
    }
    const now = new Date();
    const reusable =
      parsed.data.rotate !== true &&
      session.checkInToken &&
      session.checkInTokenExpiresAt &&
      session.checkInTokenExpiresAt.getTime() > now.getTime();
    let token = session.checkInToken;
    let opensAt = session.checkInOpensAt;
    let expiresAt = session.checkInTokenExpiresAt;
    if (!reusable) {
      const window = checkInTokenWindow({
        checkInWindowMinutes: record.checkInWindowMinutes,
        endedAt: session.endedAt,
        scheduledAt: session.scheduledAt,
      });
      token = generateCheckInToken();
      ({ expiresAt, opensAt } = window);
      await db
        .update(leagueSession)
        .set({
          checkInOpensAt: opensAt,
          checkInToken: token,
          checkInTokenExpiresAt: expiresAt,
          updatedAt: now,
        })
        .where(eq(leagueSession.id, session.id));
    }
    return c.json(
      {
        expiresAt: expiresAt?.toISOString() ?? null,
        opensAt: opensAt?.toISOString() ?? null,
        path: `/leagues/check-in/${token}`,
        token,
      },
      HttpStatusCodes.OK
    );
  })
  .delete("/:id/sessions/:sessionId/check-in-token", requireAuth, async (c) => {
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
      return c.json(sessionNotFound(), HttpStatusCodes.NOT_FOUND);
    }
    await db
      .update(leagueSession)
      .set({
        checkInOpensAt: null,
        checkInToken: null,
        checkInTokenExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(eq(leagueSession.id, session.id));
    return c.json({ revoked: true }, HttpStatusCodes.OK);
  })

  // ---- Check-in desk -------------------------------------------------------
  .get(
    "/:id/sessions/:sessionId/check-ins",
    requireAuth,
    zValidator("query", deskQuerySchema, validationHook),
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
      const session = await findSession(
        db,
        access.league.id,
        c.req.param("sessionId")
      );
      if (!session) {
        return c.json(sessionNotFound(), HttpStatusCodes.NOT_FOUND);
      }
      const query = c.req.valid("query");
      const desk = await loadDesk(db, {
        divisionId: query.divisionId,
        record: access.league,
        session,
        sort: query.sort,
      });
      return c.json(
        { ...desk, session: toSessionSummary(session) },
        HttpStatusCodes.OK
      );
    }
  )
  .post(
    "/:id/sessions/:sessionId/check-ins",
    requireAuth,
    zValidator("json", deskCheckInSchema, validationHook),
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
        return c.json(sessionNotFound(), HttpStatusCodes.NOT_FOUND);
      }
      if (!OPEN_SESSION_STATUSES.has(session.status)) {
        return c.json(
          sessionNotActive(session.status),
          HttpStatusCodes.CONFLICT
        );
      }
      const input = c.req.valid("json");
      const member = await findRosterMember(db, record.id, input.userId);
      if (!member?.active) {
        return c.json(
          errorBody("NOT_ON_ROSTER", "That player isn't on the roster"),
          HttpStatusCodes.FORBIDDEN
        );
      }
      const existingRow = await findCheckIn(db, session.id, input.userId);
      const existing = existingRow ? toCheckInRecord(existingRow) : null;
      const built = buildCheckInRecord({
        checkedInByUserId: c.var.authSession.user.id,
        existing,
        explicitLate: input.late,
        method: "tap",
        now: new Date(),
        session,
        userId: input.userId,
      });
      if (!built.ok) {
        return c.json(
          errorBody(built.code, built.message, built.details),
          HttpStatusCodes.CONFLICT
        );
      }
      let checkIn = built.value;
      const isNew = !existing || existing.status === "withdrawn";
      if (isNew && input.late === false) {
        checkIn = { ...checkIn, availableFromRound: 0, late: false };
      }
      if (input.status === "sitting_out") {
        checkIn = isNew
          ? { ...applySitOut(checkIn), availableFromRound: 0 }
          : applySitOut(checkIn);
      } else if (input.status === "checked_in" && !isNew) {
        checkIn = applyBackIn(checkIn);
      }
      if (isNew || checkIn.status !== existing?.status) {
        await writeCheckIn(db, { checkIn, member, record, session });
      }
      const desk = await loadDesk(db, { record, session });
      return c.json(
        { checkIn: toCheckInBody(checkIn), counts: desk.counts },
        isNew ? HttpStatusCodes.CREATED : HttpStatusCodes.OK
      );
    }
  )
  .patch(
    "/:id/sessions/:sessionId/check-ins/:userId",
    requireAuth,
    zValidator("json", deskUpdateSchema, validationHook),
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
        return c.json(sessionNotFound(), HttpStatusCodes.NOT_FOUND);
      }
      if (!OPEN_SESSION_STATUSES.has(session.status)) {
        return c.json(
          sessionNotActive(session.status),
          HttpStatusCodes.CONFLICT
        );
      }
      const row = await findCheckIn(db, session.id, c.req.param("userId"));
      if (!row) {
        return c.json(
          errorBody("CHECK_IN_NOT_FOUND", "That player hasn't checked in"),
          HttpStatusCodes.NOT_FOUND
        );
      }
      const input = c.req.valid("json");
      if (
        input.availableFromRound !== undefined &&
        input.availableFromRound > session.currentRound + 1
      ) {
        return c.json(
          validationErrorBody(
            "availableFromRound must be between 0 and the next round",
            { max: session.currentRound + 1 }
          ),
          HttpStatusCodes.UNPROCESSABLE_ENTITY
        );
      }
      let checkIn = toCheckInRecord(row);
      if (input.status === "withdrawn") {
        checkIn = { ...checkIn, status: "withdrawn" };
      } else if (input.status === "sitting_out") {
        checkIn = applySitOut(checkIn);
      } else if (input.status === "checked_in") {
        checkIn = applyBackIn(checkIn);
      }
      if (input.playNow) {
        checkIn = applyPlayNow(checkIn, session.currentRound);
      }
      if (input.sitOutNextRound) {
        checkIn = applySitOut(checkIn);
      }
      if (input.availableFromRound !== undefined) {
        checkIn = { ...checkIn, availableFromRound: input.availableFromRound };
      }
      await writeCheckIn(db, {
        checkIn,
        member: { divisionId: row.divisionId, teamId: row.teamId },
        record,
        session,
      });
      const desk = await loadDesk(db, { record, session });
      return c.json(
        { checkIn: toCheckInBody(checkIn), counts: desk.counts },
        HttpStatusCodes.OK
      );
    }
  )
  .delete(
    "/:id/sessions/:sessionId/check-ins/:userId",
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
        return c.json(sessionNotFound(), HttpStatusCodes.NOT_FOUND);
      }
      if (!OPEN_SESSION_STATUSES.has(session.status)) {
        return c.json(
          sessionNotActive(session.status),
          HttpStatusCodes.CONFLICT
        );
      }
      const row = await findCheckIn(db, session.id, c.req.param("userId"));
      if (!row) {
        return c.json(
          errorBody("CHECK_IN_NOT_FOUND", "That player hasn't checked in"),
          HttpStatusCodes.NOT_FOUND
        );
      }
      const checkIn: CheckInRecord = {
        ...toCheckInRecord(row),
        status: "withdrawn",
      };
      await writeCheckIn(db, {
        checkIn,
        member: { divisionId: row.divisionId, teamId: row.teamId },
        record,
        session,
      });
      const desk = await loadDesk(db, { record, session });
      return c.json(
        { checkIn: toCheckInBody(checkIn), counts: desk.counts },
        HttpStatusCodes.OK
      );
    }
  );
