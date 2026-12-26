import { zValidator } from "@hono/zod-validator";
import { createDb } from "@rallycaststv/db";
import { organization } from "@rallycaststv/db/schema/domain";
import {
  league,
  leagueDivision,
  leagueLadderStepHistory,
  leagueMatchup,
  leagueRosterMember,
  leagueSession,
  leagueStanding,
  leagueTeam,
} from "@rallycaststv/db/schema/leagues";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Hono } from "hono";
import * as HttpStatusCodes from "stoker/http-status-codes";
import { z } from "zod";

import { createId } from "../../lib/ids";
import { resolveLeagueWebOrigin } from "../../lib/league-email";
import { getLeagueManager } from "../../lib/league/access";
import { buildLeagueCalendarIcs } from "../../lib/league/ics";
import {
  asBatch,
  computeAndPersistStandings,
  standingsSubjectType,
} from "../../lib/league/persist-standings";
import { resolveStepFloor } from "../../lib/league/standings";
import type { AppEnv } from "../../lib/types";
import { optionalAuth, requireAuth } from "../../middleware/auth";
import { buildAutonomousMatchupBoard } from "./player-matchups";
import { queueLeagueSync, withLeagueMode } from "./response";
import { accessErrorBody, errorBody } from "./route-helpers";
import {
  countActiveRoster,
  findUserByUsername,
  listDivisions,
  listNextSessions,
  listStandings,
  PUBLIC_STATUSES,
  recomputeCurrentUnits,
  resolvePublicLeagueAccess,
  resolveSessionFormat,
  toLeagueSummary,
  toOrganizationSummary,
  toRosterMemberRow,
  toSessionSummary,
  validationErrorBody,
  validationFailureBody,
  validationHook,
} from "./shared";
import type {
  Db,
  LeagueRecord,
  OrganizationRecord,
  RosterMemberRecord,
  SessionSummary,
  StandingRow,
  TeamRow,
  UserSummary,
} from "./shared";
import {
  computePreviewForActiveSession,
  standingsConfig,
  toStandingRows,
} from "./standings-view";

const listQuerySchema = z.object({
  containerType: z.enum(["league", "ladder"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  organizationId: z.string().min(1).optional(),
  q: z.string().trim().min(1).optional(),
  sessionFormat: z
    .enum(["social_rotate", "fixed_shuffle", "pool_play", "up_down_ladder"])
    .optional(),
  state: z.string().trim().min(1).optional(),
});

const joinSchema = z.object({
  divisionId: z.string().min(1).optional(),
  partnerUsername: z.string().trim().min(1).optional(),
  rating: z.number().min(0).max(8).optional(),
});

const loadRosterMember = async (
  db: Db,
  leagueId: string,
  userId: string
): Promise<RosterMemberRecord | null> => {
  const [row] = await db
    .select()
    .from(leagueRosterMember)
    .where(
      and(
        eq(leagueRosterMember.leagueId, leagueId),
        eq(leagueRosterMember.userId, userId)
      )
    )
    .limit(1);
  return row ?? null;
};

const getTeamName = async (
  db: Db,
  teamId: string | null
): Promise<string | null> => {
  if (!teamId) {
    return null;
  }
  const [team] = await db
    .select({ name: leagueTeam.name })
    .from(leagueTeam)
    .where(eq(leagueTeam.id, teamId))
    .limit(1);
  return team?.name ?? null;
};

const loadPublicLeagueDetail = async (
  db: Db,
  record: LeagueRecord,
  authUserId: string | undefined
) => {
  const [divisions, upcomingRows, standings, viewerMember] = await Promise.all([
    listDivisions(db, record.id),
    db
      .select()
      .from(leagueSession)
      .where(
        and(
          eq(leagueSession.leagueId, record.id),
          inArray(leagueSession.status, ["scheduled", "check_in", "active"])
        )
      )
      .orderBy(asc(leagueSession.scheduledAt))
      .limit(5),
    listStandings(db, record.id),
    authUserId
      ? db
          .select({
            paymentStatus: leagueRosterMember.paymentStatus,
            teamId: leagueRosterMember.teamId,
          })
          .from(leagueRosterMember)
          .where(
            and(
              eq(leagueRosterMember.leagueId, record.id),
              eq(leagueRosterMember.userId, authUserId),
              eq(leagueRosterMember.active, true)
            )
          )
          .limit(2)
      : Promise.resolve([]),
  ]);
  return {
    divisions,
    standings,
    upcomingSessions: upcomingRows.map((session) => toSessionSummary(session)),
    viewerMember,
  };
};

const toNextSessionSummary = (sessions: SessionSummary[]) => {
  const [first] = sessions;
  if (!first) {
    return null;
  }
  return {
    id: first.id,
    scheduledAt: first.scheduledAt,
    sessionNumber: first.sessionNumber,
    status: first.status,
  };
};

const canViewerJoin = (record: LeagueRecord, onRoster: boolean): boolean => {
  if (onRoster) {
    return false;
  }
  if (record.status !== "recruiting" && record.status !== "active") {
    return false;
  }
  if (record.visibility === "hidden") {
    return false;
  }
  if (record.currentUnits >= record.maxUnits) {
    return false;
  }
  return Boolean(record.joinCode);
};

const toPlayoffSummary = (record: LeagueRecord) => {
  if (!record.playoffEventId) {
    return null;
  }
  return {
    eventId: record.playoffEventId,
    seededAt: record.playoffSeededAt
      ? record.playoffSeededAt.toISOString()
      : null,
  };
};

type JoinInput = z.infer<typeof joinSchema>;

interface JoinResult {
  body: object;
  status: 201 | 404 | 409 | 422 | 500;
}

interface JoinFailure {
  body: object;
  ok: false;
  status: 404 | 409 | 422;
}

type JoinRequestResult =
  | {
      ok: true;
      partnerUsername: string | undefined;
      record: LeagueRecord;
    }
  | JoinFailure;

interface JoinContext {
  callerSummary: UserSummary;
  divisionId: string | null;
  existingCaller: RosterMemberRecord | null;
  input: JoinInput;
  now: Date;
  paymentStatus: "free" | "pending";
  record: LeagueRecord;
}

const validateJoinRequest = (
  record: LeagueRecord | undefined,
  input: JoinInput
): JoinRequestResult => {
  if (!record || !record.organizationId || record.visibility === "hidden") {
    return {
      body: { code: "LEAGUE_NOT_FOUND", message: "League not found" },
      ok: false,
      status: 404,
    };
  }
  if (record.status !== "recruiting" && record.status !== "active") {
    return {
      body: {
        code: "LEAGUE_LOCKED",
        message: "This league is not accepting new players",
      },
      ok: false,
      status: 409,
    };
  }
  const partnerUsername = input.partnerUsername?.trim();
  if (partnerUsername && record.matchupType === "singles") {
    return {
      body: validationErrorBody("Singles leagues don't use partners", {
        partnerUsername,
      }),
      ok: false,
      status: 422,
    };
  }
  return { ok: true, partnerUsername, record };
};

const resolveJoinDivision = async (
  db: Db,
  leagueId: string,
  requestedDivisionId: string | undefined
): Promise<
  | { divisionId: string | null; ok: true }
  | { body: object; ok: false; status: 404 }
> => {
  if (requestedDivisionId) {
    const [division] = await db
      .select({ id: leagueDivision.id })
      .from(leagueDivision)
      .where(
        and(
          eq(leagueDivision.id, requestedDivisionId),
          eq(leagueDivision.leagueId, leagueId)
        )
      )
      .limit(1);
    if (!division) {
      return {
        body: { code: "DIVISION_NOT_FOUND", message: "Division not found" },
        ok: false,
        status: 404,
      };
    }
    return { divisionId: division.id, ok: true };
  }
  const [division] = await db
    .select({ id: leagueDivision.id })
    .from(leagueDivision)
    .where(eq(leagueDivision.leagueId, leagueId))
    .orderBy(asc(leagueDivision.sortOrder), asc(leagueDivision.createdAt))
    .limit(1);
  return { divisionId: division?.id ?? null, ok: true };
};

const buildRosterWrite = (
  db: Db,
  args: {
    divisionId: string | null;
    existing: RosterMemberRecord | null;
    leagueId: string;
    memberUser: UserSummary;
    now: Date;
    paymentStatus: "free" | "pending";
    rating: number | null;
    teamId: string | null;
  }
) => {
  if (args.existing) {
    return db
      .update(leagueRosterMember)
      .set({
        active: true,
        displayName: args.existing.displayName || args.memberUser.name,
        divisionId: args.divisionId,
        paymentStatus: args.paymentStatus,
        rating: args.rating,
        squadLine: "STARTER",
        subForUserId: null,
        teamId: args.teamId,
        updatedAt: args.now,
      })
      .where(eq(leagueRosterMember.id, args.existing.id))
      .returning();
  }
  return db
    .insert(leagueRosterMember)
    .values({
      active: true,
      createdAt: args.now,
      displayName: args.memberUser.name,
      divisionId: args.divisionId,
      id: createId(),
      leagueId: args.leagueId,
      paymentStatus: args.paymentStatus,
      rating: args.rating,
      squadLine: "STARTER",
      teamId: args.teamId,
      updatedAt: args.now,
      userId: args.memberUser.id,
    })
    .returning();
};

const joinWithPartner = async (
  db: Db,
  context: JoinContext & { partnerUsername: string }
): Promise<JoinResult> => {
  const {
    callerSummary,
    divisionId,
    existingCaller,
    input,
    now,
    partnerUsername,
    paymentStatus,
    record,
  } = context;
  const partner = await findUserByUsername(db, partnerUsername);
  if (!partner) {
    return {
      body: { code: "USER_NOT_FOUND", message: "Player not found" },
      status: 404,
    };
  }
  if (partner.id === callerSummary.id) {
    return {
      body: validationErrorBody("You can't partner with yourself"),
      status: 422,
    };
  }
  const existingPartner = await loadRosterMember(db, record.id, partner.id);
  if (existingPartner?.active) {
    return {
      body: {
        code: "ALREADY_ON_ROSTER",
        details: { username: partner.username },
        message: "That player is already on the roster",
      },
      status: 409,
    };
  }
  const activeCount = await countActiveRoster(db, record.id);
  if (activeCount + 2 > record.maxUnits) {
    return {
      body: {
        code: "CAPACITY_REACHED",
        details: {
          activeCount,
          maxUnits: record.maxUnits,
          required: 2,
        },
        message: "This league is full",
      },
      status: 409,
    };
  }

  const teamId = createId();
  const teamName = `${callerSummary.name} / ${partner.name}`;
  const callerRating = input.rating ?? existingCaller?.rating ?? null;
  const partnerRating = existingPartner?.rating ?? null;
  const teamInsert = db
    .insert(leagueTeam)
    .values({
      active: true,
      captainUserId: callerSummary.id,
      createdAt: now,
      divisionId,
      id: teamId,
      leagueId: record.id,
      matchesLost: 0,
      matchesWon: 0,
      name: teamName,
      pointsDiff: 0,
      skill: null,
      teamPoints: 0,
      updatedAt: now,
    })
    .returning();
  // One D1 batch keeps the team and both roster rows atomic. Every statement
  // writes a single row, so the 90-bind chunk budget is safe.
  const statements = [
    teamInsert,
    buildRosterWrite(db, {
      divisionId,
      existing: existingCaller,
      leagueId: record.id,
      memberUser: callerSummary,
      now,
      paymentStatus,
      rating: callerRating,
      teamId,
    }),
    buildRosterWrite(db, {
      divisionId,
      existing: existingPartner,
      leagueId: record.id,
      memberUser: partner,
      now,
      paymentStatus,
      rating: partnerRating,
      teamId,
    }),
  ] as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]];
  const batchResults = (await db.batch(statements)) as unknown as [
    (typeof leagueTeam.$inferSelect)[],
    RosterMemberRecord[],
    RosterMemberRecord[],
  ];
  const [[team], [callerMember], [partnerMember]] = batchResults;
  if (!team || !callerMember || !partnerMember) {
    return {
      body: { message: "Could not create the team" },
      status: 500,
    };
  }
  await recomputeCurrentUnits(db, record.id);
  const callerRow = toRosterMemberRow(callerMember, callerSummary, teamName);
  const partnerRow = toRosterMemberRow(partnerMember, partner, teamName);
  const teamRow: TeamRow = {
    active: true,
    captainUserId: callerSummary.id,
    divisionId,
    id: teamId,
    leagueId: record.id,
    name: teamName,
    skill: null,
    starters: [
      {
        displayName: callerSummary.name,
        image: callerSummary.image,
        rating: callerRating,
        userId: callerSummary.id,
        username: callerSummary.username,
      },
      {
        displayName: partner.name,
        image: partner.image,
        rating: partnerRating,
        userId: partner.id,
        username: partner.username,
      },
    ],
    subs: [],
  };
  return {
    body: {
      ...(paymentStatus === "pending" ? { checkoutRequired: true } : {}),
      member: callerRow,
      members: [callerRow, partnerRow],
      team: teamRow,
    },
    status: 201,
  };
};

const joinSolo = async (db: Db, context: JoinContext): Promise<JoinResult> => {
  const {
    callerSummary,
    divisionId,
    existingCaller,
    input,
    now,
    paymentStatus,
    record,
  } = context;
  const activeCount = await countActiveRoster(db, record.id);
  if (activeCount + 1 > record.maxUnits) {
    return {
      body: {
        code: "CAPACITY_REACHED",
        details: {
          activeCount,
          maxUnits: record.maxUnits,
          required: 1,
        },
        message: "This league is full",
      },
      status: 409,
    };
  }
  const resolvedDivisionId = divisionId ?? existingCaller?.divisionId ?? null;
  const [memberRecord] = await buildRosterWrite(db, {
    divisionId: resolvedDivisionId,
    existing: existingCaller,
    leagueId: record.id,
    memberUser: callerSummary,
    now,
    paymentStatus,
    rating: input.rating ?? existingCaller?.rating ?? null,
    teamId: existingCaller?.teamId ?? null,
  });
  if (!memberRecord) {
    return {
      body: { message: "Could not join the league" },
      status: 500,
    };
  }
  await recomputeCurrentUnits(db, record.id);
  const teamName = await getTeamName(db, memberRecord.teamId);
  return {
    body: {
      ...(paymentStatus === "pending" ? { checkoutRequired: true } : {}),
      member: toRosterMemberRow(memberRecord, callerSummary, teamName),
    },
    status: 201,
  };
};

const toPublicOrganization = (org: OrganizationRecord) => ({
  ...toOrganizationSummary(org),
  isOfficial: org.isOfficial,
});

const ladderStepSchema = z.object({
  step: z.number().int().min(1),
});

/**
 * Live standings projection for league reads: when a session is active, or an
 * active roster member/team is missing from the persisted snapshot, compute in
 * memory over completed sessions plus the active session without persisting
 * (the public standings shape is intentionally live per spec §5.8).
 */
const standingsProjection = async (
  db: Db,
  record: LeagueRecord,
  checkMissingSubject: boolean
): Promise<{ standings: StandingRow[] } | null> => {
  const activeSessions = await db
    .select({ id: leagueSession.id })
    .from(leagueSession)
    .where(
      and(
        eq(leagueSession.leagueId, record.id),
        eq(leagueSession.status, "active")
      )
    );
  if (activeSessions.length === 0 && !checkMissingSubject) {
    return null;
  }
  if (checkMissingSubject && activeSessions.length === 0) {
    const rosterSubjectType = standingsSubjectType(record);
    const [persisted, rosterRows, teamRows] = await Promise.all([
      db
        .select({
          subjectId: leagueStanding.subjectId,
          subjectType: leagueStanding.subjectType,
        })
        .from(leagueStanding)
        .where(eq(leagueStanding.leagueId, record.id)),
      rosterSubjectType === "team"
        ? Promise.resolve([])
        : db
            .select({ userId: leagueRosterMember.userId })
            .from(leagueRosterMember)
            .where(
              and(
                eq(leagueRosterMember.leagueId, record.id),
                eq(leagueRosterMember.active, true)
              )
            ),
      rosterSubjectType === "team"
        ? db
            .select({ id: leagueTeam.id })
            .from(leagueTeam)
            .where(
              and(
                eq(leagueTeam.leagueId, record.id),
                eq(leagueTeam.active, true)
              )
            )
        : Promise.resolve([]),
    ]);
    const snapshotIds = new Set(
      persisted
        .filter((row) => row.subjectType === rosterSubjectType)
        .map((row) => row.subjectId)
    );
    const activeIds =
      rosterSubjectType === "team"
        ? (teamRows as { id: string }[]).map((row) => row.id)
        : (rosterRows as { userId: string }[]).map((row) => row.userId);
    const missingSubject = activeIds.some((id) => !snapshotIds.has(id));
    if (!missingSubject) {
      return null;
    }
  }
  const computed = await computePreviewForActiveSession(db, record);
  return { standings: await toStandingRows(db, record.id, computed) };
};

export const publicRouter = new Hono<AppEnv>()
  .get("/", zValidator("query", listQuerySchema, validationHook), async (c) => {
    const db = createDb(c.env.DB);
    const query = c.req.valid("query");
    const rows = await db
      .select({ league, organization })
      .from(league)
      .innerJoin(organization, eq(league.organizationId, organization.id))
      .where(
        and(
          inArray(league.status, [...PUBLIC_STATUSES]),
          eq(league.visibility, "public")
        )
      );
    const normalizedQuery = query.q?.toLowerCase();
    const normalizedState = query.state?.toLowerCase();
    const filtered = rows.filter(({ league: record, organization: org }) => {
      if (
        query.organizationId &&
        record.organizationId !== query.organizationId
      ) {
        return false;
      }
      if (query.containerType && record.containerType !== query.containerType) {
        return false;
      }
      if (
        query.sessionFormat &&
        resolveSessionFormat(record) !== query.sessionFormat
      ) {
        return false;
      }
      if (
        normalizedState &&
        (org.state ?? "").toLowerCase() !== normalizedState
      ) {
        return false;
      }
      if (normalizedQuery) {
        const haystack = [
          record.name,
          record.locationLabel,
          record.description ?? "",
          org.name,
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(normalizedQuery)) {
          return false;
        }
      }
      return true;
    });
    const nextSessions = await listNextSessions(
      db,
      filtered.map((row) => row.league.id)
    );
    filtered.sort((left, right) => {
      const officialDiff =
        Number(right.organization.isOfficial) -
        Number(left.organization.isOfficial);
      if (officialDiff !== 0) {
        return officialDiff;
      }
      const leftNext = nextSessions.get(left.league.id)?.scheduledAt;
      const rightNext = nextSessions.get(right.league.id)?.scheduledAt;
      if (leftNext && rightNext && leftNext !== rightNext) {
        return leftNext < rightNext ? -1 : 1;
      }
      if (leftNext && !rightNext) {
        return -1;
      }
      if (!leftNext && rightNext) {
        return 1;
      }
      return right.league.updatedAt.getTime() - left.league.updatedAt.getTime();
    });
    const page = filtered.slice(query.offset, query.offset + query.limit);
    return c.json(
      {
        leagues: page.map(({ league: record, organization: org }) =>
          withLeagueMode(
            toLeagueSummary(record, {
              includeJoinCode: false,
              nextSession: nextSessions.get(record.id) ?? null,
              organization: toPublicOrganization(org),
            }),
            record
          )
        ),
      },
      HttpStatusCodes.OK
    );
  })
  .get("/public/:id", optionalAuth, async (c) => {
    const db = createDb(c.env.DB);
    const authUserId = c.var.authSession?.user?.id;
    const access = await resolvePublicLeagueAccess(
      db,
      c.req.param("id"),
      authUserId,
      c.req.query("code")
    );
    if (!access.ok) {
      return c.json(
        { code: "LEAGUE_NOT_FOUND", message: "League not found" },
        HttpStatusCodes.NOT_FOUND
      );
    }
    const record = access.league;
    const { divisions, standings, upcomingSessions, viewerMember } =
      await loadPublicLeagueDetail(db, record, authUserId);
    const nextSession = toNextSessionSummary(upcomingSessions);
    const organizationSummary = access.organization
      ? toPublicOrganization(access.organization)
      : null;
    const revealJoinCode =
      access.manager || access.matchingCode || record.visibility === "public";
    const [viewerRow] = viewerMember;
    const onRoster = Boolean(viewerRow);

    return c.json(
      {
        canJoin: canViewerJoin(record, onRoster),
        divisions,
        joinCode: revealJoinCode ? (record.joinCode ?? null) : null,
        league: withLeagueMode(
          toLeagueSummary(record, {
            includeJoinCode: revealJoinCode,
            nextSession,
            organization: organizationSummary,
          }),
          record
        ),
        organization: organizationSummary,
        playoff: toPlayoffSummary(record),
        standings,
        upcomingSessions,
        viewer: {
          authenticated: Boolean(authUserId),
          onRoster,
          paymentStatus: viewerRow?.paymentStatus ?? null,
          teamId: viewerRow?.teamId ?? null,
        },
      },
      HttpStatusCodes.OK
    );
  })
  .post("/join/:code", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const { user: authUser } = c.var.authSession;
    // Joining is commonly a bare POST (no body) or `{}`. Parse leniently so
    // empty bodies still mean "solo join" instead of a JSON parse error.
    let rawBody: unknown = {};
    try {
      rawBody = await c.req.json();
    } catch {
      rawBody = {};
    }
    const parsed = joinSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      return c.json(validationFailureBody(parsed.error.issues), 400);
    }
    const input = parsed.data;
    const [record] = await db
      .select()
      .from(league)
      .where(eq(league.joinCode, c.req.param("code")))
      .limit(1);
    const request = validateJoinRequest(record, input);
    if (!request.ok) {
      return c.json(request.body, request.status);
    }
    const joinRecord = request.record;
    const division = await resolveJoinDivision(
      db,
      joinRecord.id,
      input.divisionId
    );
    if (!division.ok) {
      return c.json(division.body, division.status);
    }
    const callerSummary: UserSummary = {
      id: authUser.id,
      image: authUser.image ?? null,
      name: authUser.name,
      username: authUser.username ?? null,
    };
    const existingCaller = await loadRosterMember(
      db,
      joinRecord.id,
      authUser.id
    );
    if (existingCaller?.active) {
      const teamName = await getTeamName(db, existingCaller.teamId);
      return c.json(
        {
          ...(existingCaller.paymentStatus === "pending"
            ? { checkoutRequired: true }
            : {}),
          alreadyOnRoster: true,
          member: toRosterMemberRow(existingCaller, callerSummary, teamName),
        },
        HttpStatusCodes.OK
      );
    }
    const context: JoinContext = {
      callerSummary,
      divisionId: division.divisionId,
      existingCaller,
      input,
      now: new Date(),
      paymentStatus: joinRecord.entryFeeCents > 0 ? "pending" : "free",
      record: joinRecord,
    };
    const result = request.partnerUsername
      ? await joinWithPartner(db, {
          ...context,
          partnerUsername: request.partnerUsername,
        })
      : await joinSolo(db, context);
    if (result.status === 201 && joinRecord.operationMode === "autonomous") {
      queueLeagueSync(c, joinRecord.id);
    }
    return c.json(result.body, result.status);
  })
  .get("/:id/calendar.ics", optionalAuth, async (c) => {
    const db = createDb(c.env.DB);
    const leagueId = c.req.param("id");
    const viewerId = c.var.authSession?.user?.id;
    const code = c.req.query("code");
    const access = await resolvePublicLeagueAccess(
      db,
      leagueId,
      viewerId,
      code
    );
    let record: LeagueRecord | null = access.ok ? access.league : null;
    const inviteCode = access.ok && access.matchingCode ? (code ?? null) : null;
    if (!record && viewerId) {
      const manager = await getLeagueManager(db, leagueId, viewerId);
      if (manager.ok) {
        record = manager.league;
      }
    }
    if (!record) {
      return c.json(
        { code: "LEAGUE_NOT_FOUND", message: "League not found" },
        HttpStatusCodes.NOT_FOUND
      );
    }
    const sessions = await db
      .select({
        id: leagueSession.id,
        scheduledAt: leagueSession.scheduledAt,
        sessionNumber: leagueSession.sessionNumber,
        status: leagueSession.status,
        title: leagueSession.title,
        weekNumber: leagueSession.weekNumber,
      })
      .from(leagueSession)
      .where(
        and(
          eq(leagueSession.leagueId, record.id),
          ne(leagueSession.status, "cancelled")
        )
      )
      .orderBy(
        asc(leagueSession.scheduledAt),
        asc(leagueSession.sessionNumber)
      );
    const calendar = buildLeagueCalendarIcs({
      inviteCode,
      league: {
        id: record.id,
        locationLabel: record.locationLabel,
        name: record.name,
        roundDurationMinutes: record.roundDurationMinutes,
        roundsPerNight: record.roundsPerNight,
        timeZone: record.timeZone,
      },
      now: new Date(),
      origin: resolveLeagueWebOrigin(c.env),
      sessions,
    });
    const safeLeagueId = record.id.replaceAll(/[^A-Za-z0-9_-]/gu, "_");
    return c.body(calendar, HttpStatusCodes.OK, {
      "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="league-${safeLeagueId}.ics"`,
      "Content-Type": "text/calendar; charset=utf-8",
      "Referrer-Policy": "no-referrer",
    });
  })
  .get("/:id/matchups", optionalAuth, async (c) => {
    const db = createDb(c.env.DB);
    const access = await resolvePublicLeagueAccess(
      db,
      c.req.param("id"),
      c.var.authSession?.user?.id,
      c.req.query("code")
    );
    if (!access.ok) {
      return c.json(
        { code: "LEAGUE_NOT_FOUND", message: "League not found" },
        HttpStatusCodes.NOT_FOUND
      );
    }
    if (access.league.operationMode === "autonomous") {
      const board = await buildAutonomousMatchupBoard(
        db,
        access.league,
        c.var.authSession?.user?.id,
        access.manager
      );
      return c.json(
        { matchups: board.matchups, weeks: board.weeks },
        HttpStatusCodes.OK
      );
    }
    const matchups = await db
      .select()
      .from(leagueMatchup)
      .where(eq(leagueMatchup.leagueId, access.league.id))
      .orderBy(leagueMatchup.weekNumber);
    return c.json({ matchups }, HttpStatusCodes.OK);
  })
  .get("/:id/standings", optionalAuth, async (c) => {
    const db = createDb(c.env.DB);
    const leagueId = c.req.param("id");
    const userId = c.var.authSession?.user?.id;
    const access = await resolvePublicLeagueAccess(
      db,
      leagueId,
      userId,
      c.req.query("code")
    );
    let record: LeagueRecord | null = null;
    let isManager = false;
    if (access.ok) {
      record = access.league;
      isManager = access.manager;
    } else if (userId) {
      const manager = await getLeagueManager(db, leagueId, userId);
      if (manager.ok) {
        record = manager.league;
        isManager = true;
      }
    }
    if (!record) {
      return c.json(
        { code: "LEAGUE_NOT_FOUND", message: "League not found" },
        HttpStatusCodes.NOT_FOUND
      );
    }
    const liveProjection = await standingsProjection(db, record, isManager);
    let standings =
      liveProjection?.standings ?? (await listStandings(db, record.id));
    const usedLive = liveProjection !== null;
    const divisionId = c.req.query("divisionId");
    if (divisionId) {
      standings = standings.filter((row) => row.divisionId === divisionId);
    }
    const includeIneligible = c.req.query("includeIneligible");
    if (includeIneligible === "0" || includeIneligible === "false") {
      standings = standings.filter((row) => row.eligible);
    }
    const divisions = await listDivisions(db, record.id);
    return c.json(
      {
        config: standingsConfig(record, isManager),
        divisions,
        live: usedLive,
        standings,
      },
      HttpStatusCodes.OK
    );
  })
  .post("/:id/standings/recompute", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const access = await getLeagueManager(
      db,
      c.req.param("id"),
      c.var.authSession.user.id
    );
    if (!access.ok) {
      return c.json(accessErrorBody(access), access.status);
    }
    const computed = await computeAndPersistStandings(db, access.league);
    const standings = await toStandingRows(db, access.league.id, computed);
    return c.json({ standings }, HttpStatusCodes.OK);
  })
  .patch(
    "/:id/standings/:userId/step",
    requireAuth,
    zValidator("json", ladderStepSchema, validationHook),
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
      if (record.containerType !== "ladder") {
        return c.json(
          errorBody("NOT_A_LADDER", "Ladder steps only apply to ladders"),
          HttpStatusCodes.BAD_REQUEST
        );
      }
      const input = c.req.valid("json");
      const userId = c.req.param("userId");
      const findStanding = async () => {
        const [row] = await db
          .select()
          .from(leagueStanding)
          .where(
            and(
              eq(leagueStanding.leagueId, record.id),
              eq(leagueStanding.subjectType, "user"),
              eq(leagueStanding.subjectId, userId)
            )
          )
          .limit(1);
        return row;
      };
      let standing = await findStanding();
      if (!standing) {
        // The manager standings view projects live roster members that aren't
        // in the persisted snapshot yet; persist once before rejecting.
        await computeAndPersistStandings(db, record);
        standing = await findStanding();
      }
      if (!standing) {
        return c.json(
          errorBody("STANDING_NOT_FOUND", "Standing not found"),
          HttpStatusCodes.NOT_FOUND
        );
      }
      const [division] = standing.divisionId
        ? await db
            .select({ ladderStepFloor: leagueDivision.ladderStepFloor })
            .from(leagueDivision)
            .where(eq(leagueDivision.id, standing.divisionId))
            .limit(1)
        : [];
      const stepFloor = resolveStepFloor(
        record.ladderStepFloor,
        division?.ladderStepFloor
      );
      if (input.step > stepFloor) {
        return c.json(
          validationErrorBody(`Step must be between 1 and ${stepFloor}`),
          HttpStatusCodes.UNPROCESSABLE_ENTITY
        );
      }
      const previousStep = standing.ladderStep ?? null;
      const now = new Date();
      if (previousStep !== input.step) {
        const delta = previousStep === null ? 0 : previousStep - input.step;
        // Spec §5.9: manual adjustments always record step history, including
        // the first placement (from_step falls back to the new step).
        const statements: BatchItem<"sqlite">[] = [
          db.insert(leagueLadderStepHistory).values({
            createdAt: now,
            createdByUserId: c.var.authSession.user.id,
            delta,
            divisionId: standing.divisionId ?? null,
            fromStep: previousStep ?? input.step,
            id: createId(),
            leagueId: record.id,
            reason: "manual",
            sessionId: null,
            toStep: input.step,
            userId,
          }),
          db
            .update(leagueStanding)
            .set({
              ladderStep: input.step,
              previousStep: previousStep ?? input.step,
              stepDelta: delta,
              updatedAt: now,
            })
            .where(eq(leagueStanding.id, standing.id)),
        ];
        await db.batch(asBatch(statements));
        await computeAndPersistStandings(db, record);
      }
      const rows = await listStandings(db, record.id);
      const updated =
        rows.find(
          (row) => row.subjectType === "user" && row.subjectId === userId
        ) ?? null;
      return c.json({ standing: updated }, HttpStatusCodes.OK);
    }
  );
