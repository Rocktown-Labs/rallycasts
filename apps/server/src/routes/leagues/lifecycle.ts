import { zValidator } from "@hono/zod-validator";
import { createDb } from "@rallycaststv/db";
import {
  organization,
  organizationMember,
} from "@rallycaststv/db/schema/domain";
import {
  league,
  leagueRosterMember,
  leagueSession,
} from "@rallycaststv/db/schema/leagues";
import { and, desc, eq, gt, inArray, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Hono } from "hono";
import * as HttpStatusCodes from "stoker/http-status-codes";
import { z } from "zod";

import { createId } from "../../lib/ids";
import { assertOrgManager, getLeagueManager } from "../../lib/league/access";
import {
  leagueHasStarted,
  refundSucceededLeaguePayments,
} from "../../lib/league/payments";
import {
  legacyFormatMirror,
  legacyFormatToModern,
  resolveLeagueDefaults,
  SESSION_FORMATS,
} from "../../lib/league/presets";
import type { LeagueDefaults } from "../../lib/league/presets";
import { isValidIanaTimeZone } from "../../lib/league/time-zone";
import { LEAGUE_CONTAINERS, MATCHUP_TYPES } from "../../lib/league/types";
import type { SessionFormat, StandingSortKey } from "../../lib/league/types";
import type { AppEnv } from "../../lib/types";
import { requireAuth } from "../../middleware/auth";
import { queueLeagueSync, withLeagueMode } from "./response";
import {
  DEFAULT_COURT_LABELS,
  generateUniqueJoinCode,
  LADDER_SEASON_WEEKS,
  listDivisions,
  listNextSessions,
  listTeamRows,
  STANDING_SORT_KEYS,
  toLeagueSummary,
  toOrganizationSummary,
  validationErrorBody as validationError,
  validationHook,
} from "./shared";
import type { LeagueRecord } from "./shared";

const standingSortSchema = z.enum(
  STANDING_SORT_KEYS as [StandingSortKey, ...StandingSortKey[]]
);
const containerTypeSchema = z.enum(LEAGUE_CONTAINERS);
const sessionFormatSchema = z.enum(
  SESSION_FORMATS as [SessionFormat, ...SessionFormat[]]
);
const matchupTypeSchema = z.enum(MATCHUP_TYPES);
const timeZoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((value) => isValidIanaTimeZone(value), {
    message: "Invalid IANA time zone",
  });

const createLeagueSchema = z
  .object({
    bestOf: z.union([z.literal(1), z.literal(3), z.literal(5)]).optional(),
    casterMode: z.enum(["none", "optional", "required"]).default("optional"),
    checkInMode: z.boolean().default(true),
    checkInWindowMinutes: z.number().int().min(0).max(240).default(30),
    containerType: containerTypeSchema,
    courtLabels: z.array(z.string().trim().min(1).max(40)).max(50).optional(),
    dayOfWeek: z.number().int().min(0).max(6).optional(),
    description: z.string().max(2000).optional(),
    divisionLabel: z.string().trim().max(80).optional(),
    entryFeeCents: z.number().int().min(0).max(1_000_000).default(0),
    isVideoLeague: z.boolean().default(true),
    ladderRollingCap: z.number().int().min(4).max(100).default(20),
    ladderStepFloor: z.number().int().min(2).max(50).default(10),
    locationLabel: z.string().trim().min(1).max(160),
    matchWindowDays: z.number().int().min(3).max(14).default(7),
    matchupType: matchupTypeSchema.optional(),
    maxUnits: z.number().int().min(4).max(512).optional(),
    name: z.string().trim().min(2).max(120),
    operationMode: z.enum(["staffed", "autonomous"]).default("staffed"),
    organizationId: z.string().min(1).optional(),
    participationGraceSessions: z.number().int().min(0).max(20).default(3),
    participationMinPct: z.number().int().min(0).max(100).default(50),
    pointTarget: z
      .union([z.literal(11), z.literal(15), z.literal(21)])
      .optional(),
    poolSize: z.number().int().min(3).max(6).optional(),
    registrationMode: z
      .enum(["direct", "draft_live", "draft_async", "rolling_pool"])
      .default("direct"),
    roundDurationMinutes: z.number().int().min(1).max(90).default(12),
    roundsPerNight: z.number().int().min(1).max(12).optional(),
    seasonEndAt: z.coerce.date().optional(),
    seasonStartAt: z.coerce.date().optional(),
    seasonWeeks: z.number().int().min(1).max(52).optional(),
    sessionFormat: sessionFormatSchema.optional(),
    skillMax: z.number().min(0).max(8).optional(),
    skillMin: z.number().min(0).max(8).optional(),
    standingsSort: z.array(standingSortSchema).optional(),
    startTime: z
      .string()
      .regex(/^\d{2}:\d{2}$/u)
      .optional(),
    startTrigger: z.enum(["manual", "on_full", "scheduled"]).optional(),
    timeZone: timeZoneSchema.optional(),
    venueId: z.string().min(1).optional(),
    visibility: z.enum(["public", "private", "hidden"]).default("public"),
    winBy: z.union([z.literal(1), z.literal(2)]).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.operationMode !== "autonomous" && !data.sessionFormat) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Required",
        path: ["sessionFormat"],
      });
    }
  });

const updateLeagueSchema = z.object({
  bestOf: z.union([z.literal(1), z.literal(3), z.literal(5)]).optional(),
  casterMode: z.enum(["none", "optional", "required"]).optional(),
  checkInMode: z.boolean().optional(),
  checkInWindowMinutes: z.number().int().min(0).max(240).optional(),
  containerType: containerTypeSchema.optional(),
  courtLabels: z.array(z.string().trim().min(1).max(40)).max(50).optional(),
  dayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
  description: z.string().max(2000).nullable().optional(),
  divisionLabel: z.string().trim().max(80).nullable().optional(),
  entryFeeCents: z.number().int().min(0).max(1_000_000).optional(),
  isVideoLeague: z.boolean().optional(),
  ladderRollingCap: z.number().int().min(4).max(100).optional(),
  ladderStepFloor: z.number().int().min(2).max(50).optional(),
  locationLabel: z.string().trim().min(1).max(160).optional(),
  matchWindowDays: z.number().int().min(3).max(14).optional(),
  matchupType: matchupTypeSchema.optional(),
  maxUnits: z.number().int().min(4).max(512).optional(),
  name: z.string().trim().min(2).max(120).optional(),
  operationMode: z.enum(["staffed", "autonomous"]).optional(),
  participationGraceSessions: z.number().int().min(0).max(20).optional(),
  participationMinPct: z.number().int().min(0).max(100).optional(),
  pointTarget: z
    .union([z.literal(11), z.literal(15), z.literal(21)])
    .optional(),
  poolSize: z.number().int().min(3).max(6).optional(),
  registrationMode: z
    .enum(["direct", "draft_live", "draft_async", "rolling_pool"])
    .optional(),
  roundDurationMinutes: z.number().int().min(1).max(90).optional(),
  roundsPerNight: z.number().int().min(1).max(12).optional(),
  seasonEndAt: z.coerce.date().nullable().optional(),
  seasonStartAt: z.coerce.date().nullable().optional(),
  seasonWeeks: z.number().int().min(1).max(52).optional(),
  sessionFormat: sessionFormatSchema.optional(),
  skillMax: z.number().min(0).max(8).nullable().optional(),
  skillMin: z.number().min(0).max(8).nullable().optional(),
  standingsSort: z.array(standingSortSchema).optional(),
  startTime: z
    .string()
    .regex(/^\d{2}:\d{2}$/u)
    .nullable()
    .optional(),
  startTrigger: z.enum(["manual", "on_full", "scheduled"]).optional(),
  timeZone: timeZoneSchema.nullable().optional(),
  venueId: z.string().min(1).nullable().optional(),
  visibility: z.enum(["public", "private", "hidden"]).optional(),
  winBy: z.union([z.literal(1), z.literal(2)]).optional(),
});

type CreateLeagueInput = z.infer<typeof createLeagueSchema>;
type UpdateLeagueInput = z.infer<typeof updateLeagueSchema>;

const resolveCourtLabels = (labels: string[] | undefined): string[] => {
  if (labels && labels.length > 0) {
    return labels;
  }
  return [...DEFAULT_COURT_LABELS];
};

/** Autonomous leagues default to two rounds per week unless a preset is tighter. */
const AUTONOMOUS_DEFAULT_ROUNDS_PER_NIGHT = 2;

const resolveCreateRoundsPerNight = (args: {
  defaults: LeagueDefaults;
  isAutonomous: boolean;
  roundsPerNight: number | undefined;
}): number => {
  if (args.roundsPerNight !== undefined) {
    return args.roundsPerNight;
  }
  if (!args.isAutonomous) {
    return args.defaults.roundsPerNight;
  }
  return Math.min(
    AUTONOMOUS_DEFAULT_ROUNDS_PER_NIGHT,
    args.defaults.roundsPerNight
  );
};

const resolveCreateSeasonWeeks = (
  data: Pick<CreateLeagueInput, "containerType" | "seasonWeeks">,
  fallback: number
): number => {
  if (data.seasonWeeks !== undefined) {
    return data.seasonWeeks;
  }
  return data.containerType === "ladder" ? LADDER_SEASON_WEEKS : fallback;
};

const validateSkillRange = (
  skillMin: number | null | undefined,
  skillMax: number | null | undefined
) => {
  if (
    skillMin !== null &&
    skillMin !== undefined &&
    skillMax !== null &&
    skillMax !== undefined &&
    skillMax < skillMin
  ) {
    return validationError(
      "Skill max must be greater than or equal to skill min",
      { skillMax, skillMin }
    );
  }
  return null;
};

const validateSeasonRange = (
  seasonStartAt: Date | null | undefined,
  seasonEndAt: Date | null | undefined
) => {
  if (seasonStartAt && seasonEndAt && seasonEndAt <= seasonStartAt) {
    return validationError("Season end must be after season start");
  }
  return null;
};

type StartTrigger = NonNullable<CreateLeagueInput["startTrigger"]>;

const validateStartRules = (args: {
  mode: "autonomous" | "staffed";
  seasonStartAt: Date | null | undefined;
  startTrigger: StartTrigger | null | undefined;
}) => {
  if (args.mode === "autonomous") {
    if (args.startTrigger === "manual") {
      return validationError("Autonomous leagues can't use manual starts", {
        startTrigger: args.startTrigger,
      });
    }
    if (args.startTrigger === "scheduled" && !args.seasonStartAt) {
      return validationError(
        "Scheduled autonomous leagues need a season start",
        {
          seasonStartAt: null,
        }
      );
    }
    return null;
  }
  if (args.startTrigger && args.startTrigger !== "on_full") {
    return validationError("Staffed leagues only start on full", {
      startTrigger: args.startTrigger,
    });
  }
  return null;
};

const validateCreateRules = (data: CreateLeagueInput) => {
  const rangeError =
    validateSkillRange(data.skillMin, data.skillMax) ??
    validateSeasonRange(data.seasonStartAt, data.seasonEndAt);
  if (rangeError) {
    return rangeError;
  }
  return validateStartRules({
    mode: data.operationMode,
    seasonStartAt: data.seasonStartAt,
    startTrigger: data.startTrigger,
  });
};

const resolveCreateSessionFormat = (
  data: Pick<
    CreateLeagueInput,
    "containerType" | "matchupType" | "sessionFormat"
  >
): SessionFormat => {
  if (data.sessionFormat) {
    return data.sessionFormat;
  }
  if (data.containerType === "ladder") {
    return "up_down_ladder";
  }
  return data.matchupType === "team" ? "pool_play" : "social_rotate";
};

const validatePatchRules = (record: LeagueRecord, data: UpdateLeagueInput) => {
  if (data.maxUnits !== undefined && data.maxUnits < record.currentUnits) {
    return validationError(
      "Capacity can't be lower than the current roster size",
      { currentUnits: record.currentUnits, maxUnits: data.maxUnits }
    );
  }
  const nextSkillMin =
    data.skillMin === undefined ? record.skillMin : data.skillMin;
  const nextSkillMax =
    data.skillMax === undefined ? record.skillMax : data.skillMax;
  const skillError = validateSkillRange(nextSkillMin, nextSkillMax);
  if (skillError) {
    return skillError;
  }
  const nextSeasonStart =
    data.seasonStartAt === undefined
      ? record.seasonStartAt
      : data.seasonStartAt;
  const nextSeasonEnd =
    data.seasonEndAt === undefined ? record.seasonEndAt : data.seasonEndAt;
  return validateSeasonRange(nextSeasonStart, nextSeasonEnd);
};

interface FormatPatchFailure {
  body: { code: string; details?: Record<string, unknown>; message: string };
  ok: false;
  status: 409 | 422;
}

type FormatPatchResult =
  | FormatPatchFailure
  | { ok: true; updates: Partial<typeof league.$inferInsert> };

const prepareFormatPatch = async (
  db: ReturnType<typeof createDb>,
  record: LeagueRecord,
  data: UpdateLeagueInput
): Promise<FormatPatchResult> => {
  const nextContainer = data.containerType ?? record.containerType;
  const currentSessionFormat =
    record.sessionFormat ?? legacyFormatToModern(record.format).sessionFormat;
  const nextFormat = data.sessionFormat ?? currentSessionFormat;
  const nextMatchup = data.matchupType ?? record.matchupType;
  const formatChanged =
    nextContainer !== record.containerType ||
    nextFormat !== currentSessionFormat ||
    nextMatchup !== record.matchupType;
  if (!formatChanged) {
    return { ok: true as const, updates: {} };
  }
  const [existingSession] = await db
    .select({ id: leagueSession.id })
    .from(leagueSession)
    .where(eq(leagueSession.leagueId, record.id))
    .limit(1);
  if (existingSession) {
    return {
      body: {
        code: "LEAGUE_LOCKED",
        message: "Format fields can't be changed after sessions exist",
      },
      ok: false as const,
      status: 409,
    };
  }
  const defaultsResult = resolveLeagueDefaults({
    containerType: nextContainer,
    matchupType: nextMatchup,
    sessionFormat: nextFormat,
  });
  if (!defaultsResult.ok) {
    return {
      body: validationError(defaultsResult.message, defaultsResult.details),
      ok: false as const,
      status: 422,
    };
  }
  const defaults = defaultsResult.value;
  return {
    ok: true as const,
    updates: {
      bestOf: defaults.bestOf,
      containerType: nextContainer,
      format: legacyFormatMirror(
        nextContainer,
        nextFormat,
        defaults.matchupType
      ),
      matchupType: defaults.matchupType,
      roundsPerNight: defaults.roundsPerNight,
      sessionFormat: nextFormat,
      standingsSort: defaults.sort.join(","),
    },
  };
};

// Scalar league columns that map 1:1 from PATCH body keys.
const PATCH_SCALAR_FIELDS = [
  "bestOf",
  "casterMode",
  "checkInMode",
  "checkInWindowMinutes",
  "dayOfWeek",
  "description",
  "divisionLabel",
  "entryFeeCents",
  "isVideoLeague",
  "ladderRollingCap",
  "ladderStepFloor",
  "locationLabel",
  "matchWindowDays",
  "maxUnits",
  "name",
  "operationMode",
  "participationGraceSessions",
  "participationMinPct",
  "pointTarget",
  "poolSize",
  "registrationMode",
  "roundDurationMinutes",
  "roundsPerNight",
  "seasonEndAt",
  "seasonStartAt",
  "seasonWeeks",
  "skillMax",
  "skillMin",
  "startTime",
  "startTrigger",
  "timeZone",
  "venueId",
  "visibility",
  "winBy",
] as const satisfies readonly (keyof UpdateLeagueInput)[];

const applyScalarPatch = (
  updates: Partial<typeof league.$inferInsert>,
  data: UpdateLeagueInput
) => {
  for (const key of PATCH_SCALAR_FIELDS) {
    if (data[key] !== undefined) {
      Object.assign(updates, { [key]: data[key] });
    }
  }
};

const fetchOrganization = async (
  db: ReturnType<typeof createDb>,
  organizationId: string | null
) => {
  if (!organizationId) {
    return null;
  }
  const [record] = await db
    .select()
    .from(organization)
    .where(eq(organization.id, organizationId))
    .limit(1);
  return record ?? null;
};

const buildLeagueResponse = async (
  db: ReturnType<typeof createDb>,
  record: LeagueRecord
) => {
  const [org, nextSessions] = await Promise.all([
    fetchOrganization(db, record.organizationId),
    listNextSessions(db, [record.id]),
  ]);
  return {
    league: withLeagueMode(
      toLeagueSummary(record, {
        includeJoinCode: true,
        nextSession: nextSessions.get(record.id) ?? null,
        organization: org ? toOrganizationSummary(org) : null,
      }),
      record
    ),
  };
};

// oxlint-disable-next-line complexity -- Flat insert payload maps validated create input and preset defaults.
const buildCreateValues = (args: {
  authUserId: string;
  data: CreateLeagueInput;
  defaults: LeagueDefaults;
  joinCode: string;
  now: Date;
  organizationId: string;
}): typeof league.$inferInsert => {
  const { authUserId, data, defaults, joinCode, now, organizationId } = args;
  const isAutonomous = data.operationMode === "autonomous";
  const effectiveSessionFormat = resolveCreateSessionFormat(data);
  return {
    bestOf: data.bestOf ?? defaults.bestOf,
    casterMode:
      isAutonomous && data.casterMode !== "none" ? "optional" : data.casterMode,
    checkInMode: isAutonomous ? false : data.checkInMode,
    checkInWindowMinutes: data.checkInWindowMinutes,
    containerType: data.containerType,
    courtLabelsJson: JSON.stringify(resolveCourtLabels(data.courtLabels)),
    createdAt: now,
    currentUnits: 0,
    currentWeek: 0,
    dayOfWeek: data.dayOfWeek ?? null,
    description: data.description ?? null,
    divisionLabel: data.divisionLabel ?? null,
    entryFeeCents: data.entryFeeCents,
    format: legacyFormatMirror(
      data.containerType,
      effectiveSessionFormat,
      defaults.matchupType
    ),
    hostUserId: authUserId,
    id: createId(),
    isVideoLeague: isAutonomous ? true : data.isVideoLeague,
    joinCode,
    ladderRollingCap: data.ladderRollingCap,
    ladderStepFloor: data.ladderStepFloor,
    locationLabel: data.locationLabel,
    matchWindowDays: data.matchWindowDays,
    matchupType: defaults.matchupType,
    maxUnits: data.maxUnits ?? defaults.preset.defaultMaxUnits,
    name: data.name,
    operationMode: data.operationMode,
    organizationId,
    participationGraceSessions: data.participationGraceSessions,
    participationMinPct: data.participationMinPct,
    pointTarget: data.pointTarget ?? defaults.preset.defaultPointTarget,
    poolSize: data.poolSize ?? defaults.preset.defaultPoolSize,
    registrationMode: data.registrationMode,
    roundDurationMinutes: data.roundDurationMinutes,
    roundsPerNight: resolveCreateRoundsPerNight({
      defaults,
      isAutonomous,
      roundsPerNight: data.roundsPerNight,
    }),
    seasonEndAt: data.seasonEndAt ?? null,
    seasonStartAt: data.seasonStartAt ?? null,
    seasonWeeks: resolveCreateSeasonWeeks(
      data,
      defaults.preset.defaultSeasonWeeks
    ),
    sessionFormat: effectiveSessionFormat,
    skillMax: data.skillMax ?? null,
    skillMin: data.skillMin ?? null,
    standingsSort: (data.standingsSort ?? defaults.sort).join(","),
    startTime: data.startTime ?? null,
    startTrigger:
      isAutonomous && data.startTrigger === "scheduled"
        ? "scheduled"
        : "on_full",
    status: "recruiting",
    timeZone: data.timeZone ?? null,
    updatedAt: now,
    updatedByUserId: authUserId,
    venueId: data.venueId ?? null,
    visibility: data.visibility,
    winBy: data.winBy ?? defaults.preset.defaultWinBy,
  };
};

export const lifecycleRouter = new Hono<AppEnv>()
  .get("/mine", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const { user: authUser } = c.var.authSession;
    const rows = await db
      .select({ league, organization, role: organizationMember.role })
      .from(league)
      .innerJoin(organization, eq(league.organizationId, organization.id))
      .innerJoin(
        organizationMember,
        and(
          eq(organizationMember.organizationId, league.organizationId),
          eq(organizationMember.userId, authUser.id),
          inArray(organizationMember.role, ["owner", "admin"])
        )
      )
      .orderBy(desc(league.updatedAt))
      .limit(100);
    const nextSessions = await listNextSessions(
      db,
      rows.map((row) => row.league.id)
    );
    return c.json(
      {
        leagues: rows.map((row) => ({
          ...withLeagueMode(
            toLeagueSummary(row.league, {
              includeJoinCode: true,
              nextSession: nextSessions.get(row.league.id) ?? null,
              organization: toOrganizationSummary(row.organization),
            }),
            row.league
          ),
          role: row.role as "admin" | "owner",
        })),
      },
      HttpStatusCodes.OK
    );
  })
  .post(
    "/",
    requireAuth,
    zValidator("json", createLeagueSchema, validationHook),
    async (c) => {
      const db = createDb(c.env.DB);
      const { user: authUser } = c.var.authSession;
      const data = c.req.valid("json");
      if (!data.organizationId) {
        return c.json(
          validationError("organizationId is required", {
            organizationId: null,
          }),
          HttpStatusCodes.UNPROCESSABLE_ENTITY
        );
      }
      const { organizationId } = data;
      const access = await assertOrgManager(db, organizationId, authUser.id);
      if (!access.ok) {
        return c.json(
          { code: access.code, message: access.message },
          access.status
        );
      }
      const effectiveSessionFormat = resolveCreateSessionFormat(data);
      const defaultsResult = resolveLeagueDefaults({
        containerType: data.containerType,
        matchupType: data.matchupType,
        sessionFormat: effectiveSessionFormat,
      });
      if (!defaultsResult.ok) {
        return c.json(
          validationError(defaultsResult.message, defaultsResult.details),
          HttpStatusCodes.UNPROCESSABLE_ENTITY
        );
      }
      const ruleError = validateCreateRules(data);
      if (ruleError) {
        return c.json(ruleError, HttpStatusCodes.UNPROCESSABLE_ENTITY);
      }
      const defaults = defaultsResult.value;
      const now = new Date();
      const joinCode = await generateUniqueJoinCode(db);
      const [created] = await db
        .insert(league)
        .values(
          buildCreateValues({
            authUserId: authUser.id,
            data,
            defaults,
            joinCode,
            now,
            organizationId,
          })
        )
        .returning();
      if (!created) {
        return c.json(
          { message: "Could not create league" },
          HttpStatusCodes.INTERNAL_SERVER_ERROR
        );
      }
      if (created.operationMode === "autonomous") {
        queueLeagueSync(c, created.id);
      }
      return c.json(
        {
          league: withLeagueMode(
            toLeagueSummary(created, {
              includeJoinCode: true,
              nextSession: null,
              organization: toOrganizationSummary(access.organization),
            }),
            created
          ),
        },
        HttpStatusCodes.CREATED
      );
    }
  )
  .get("/:id", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const manager = await getLeagueManager(
      db,
      c.req.param("id"),
      c.var.authSession.user.id
    );
    if (!manager.ok) {
      return c.json(
        { code: manager.code, message: manager.message },
        manager.status
      );
    }
    const record = manager.league;
    const [
      org,
      divisions,
      teams,
      rosterCountRows,
      sessionCountRows,
      nextSessions,
    ] = await Promise.all([
      fetchOrganization(db, record.organizationId),
      listDivisions(db, record.id),
      listTeamRows(db, record.id),
      db
        .select({ count: sql<number>`count(*)` })
        .from(leagueRosterMember)
        .where(
          and(
            eq(leagueRosterMember.leagueId, record.id),
            eq(leagueRosterMember.active, true)
          )
        ),
      db
        .select({
          count: sql<number>`count(*)`,
          status: leagueSession.status,
        })
        .from(leagueSession)
        .where(eq(leagueSession.leagueId, record.id))
        .groupBy(leagueSession.status),
      listNextSessions(db, [record.id]),
    ]);
    const nextSession = nextSessions.get(record.id) ?? null;
    const organizationSummary = org ? toOrganizationSummary(org) : null;
    const sessionCounts = new Map(
      sessionCountRows.map((row) => [row.status, Number(row.count)])
    );
    return c.json(
      {
        counts: {
          nextSession,
          rosterActive: Number(rosterCountRows[0]?.count ?? 0),
          sessionsCompleted: sessionCounts.get("completed") ?? 0,
          sessionsScheduled:
            (sessionCounts.get("scheduled") ?? 0) +
            (sessionCounts.get("check_in") ?? 0),
          teamsActive: teams.filter((team) => team.active).length,
        },
        divisions,
        league: withLeagueMode(
          toLeagueSummary(record, {
            includeJoinCode: true,
            nextSession,
            organization: organizationSummary,
          }),
          record
        ),
        organization: organizationSummary,
        teams,
      },
      HttpStatusCodes.OK
    );
  })
  .patch(
    "/:id",
    requireAuth,
    zValidator("json", updateLeagueSchema, validationHook),
    // oxlint-disable-next-line complexity -- PATCH guards mode lock/start rules and applies autonomous overrides.
    async (c) => {
      const db = createDb(c.env.DB);
      const { user: authUser } = c.var.authSession;
      const manager = await getLeagueManager(
        db,
        c.req.param("id"),
        authUser.id
      );
      if (!manager.ok) {
        return c.json(
          { code: manager.code, message: manager.message },
          manager.status
        );
      }
      const record = manager.league;
      const data = c.req.valid("json");
      if (
        data.operationMode !== undefined &&
        data.operationMode !== record.operationMode &&
        record.status !== "recruiting"
      ) {
        return c.json(
          {
            code: "MODE_LOCKED",
            message: "Operation mode can't change after recruiting ends",
          },
          HttpStatusCodes.CONFLICT
        );
      }
      const ruleError = validatePatchRules(record, data);
      if (ruleError) {
        return c.json(ruleError, HttpStatusCodes.UNPROCESSABLE_ENTITY);
      }
      const formatPatch = await prepareFormatPatch(db, record, data);
      if (!formatPatch.ok) {
        return c.json(formatPatch.body, formatPatch.status);
      }
      const now = new Date();
      const updates: Partial<typeof league.$inferInsert> = {
        ...formatPatch.updates,
        updatedAt: now,
        updatedByUserId: authUser.id,
      };
      applyScalarPatch(updates, data);
      const nextMode = updates.operationMode ?? record.operationMode;
      let nextTrigger = updates.startTrigger ?? record.startTrigger;
      const nextSeasonStart =
        updates.seasonStartAt === undefined
          ? record.seasonStartAt
          : updates.seasonStartAt;
      if (
        nextMode === "staffed" &&
        data.startTrigger === undefined &&
        nextTrigger !== "on_full"
      ) {
        updates.startTrigger = "on_full";
        nextTrigger = "on_full";
      }
      const startError = validateStartRules({
        mode: nextMode,
        seasonStartAt: nextSeasonStart,
        startTrigger: nextTrigger,
      });
      if (startError) {
        return c.json(startError, HttpStatusCodes.UNPROCESSABLE_ENTITY);
      }
      if (nextMode === "autonomous") {
        updates.checkInMode = false;
        updates.isVideoLeague = true;
        const nextCaster = updates.casterMode ?? record.casterMode;
        if (nextCaster !== "none") {
          updates.casterMode = "optional";
        }
      } else if (
        record.operationMode === "autonomous" &&
        data.checkInMode === undefined
      ) {
        // Autonomous constraints turned check-in off; restore the staffed
        // default when switching back unless the caller chose explicitly.
        updates.checkInMode = true;
      }
      if (data.standingsSort !== undefined) {
        updates.standingsSort = data.standingsSort.join(",");
      }
      if (data.courtLabels !== undefined) {
        updates.courtLabelsJson = JSON.stringify(
          resolveCourtLabels(data.courtLabels)
        );
      }
      const [updated] = await db
        .update(league)
        .set(updates)
        .where(eq(league.id, record.id))
        .returning();
      if (!updated) {
        return c.json(
          { message: "League not found" },
          HttpStatusCodes.NOT_FOUND
        );
      }
      if (
        updated.operationMode === "autonomous" ||
        record.operationMode === "autonomous"
      ) {
        queueLeagueSync(c, updated.id);
      }
      return c.json(await buildLeagueResponse(db, updated), HttpStatusCodes.OK);
    }
  )
  .post("/:id/cancel", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const { user: authUser } = c.var.authSession;
    const manager = await getLeagueManager(db, c.req.param("id"), authUser.id);
    if (!manager.ok) {
      return c.json(
        { code: manager.code, message: manager.message },
        manager.status
      );
    }
    const record = manager.league;
    const now = new Date();
    // Cancel upcoming sessions (future scheduled plus any open check-in) and
    // the league itself in one D1 batch so they can't diverge.
    const cancelSessions = db
      .update(leagueSession)
      .set({ status: "cancelled", updatedAt: now })
      .where(
        and(
          eq(leagueSession.leagueId, record.id),
          or(
            and(
              eq(leagueSession.status, "scheduled"),
              gt(leagueSession.scheduledAt, now)
            ),
            eq(leagueSession.status, "check_in")
          )
        )
      );
    const updateLeague = db
      .update(league)
      .set({
        status: "cancelled",
        updatedAt: now,
        updatedByUserId: authUser.id,
      })
      .where(eq(league.id, record.id))
      .returning();
    const batchResults = (await db.batch([
      cancelSessions,
      updateLeague,
    ] as unknown as [
      BatchItem<"sqlite">,
      ...BatchItem<"sqlite">[],
    ])) as unknown as [unknown, LeagueRecord[]];
    const [, [updatedRow]] = batchResults;
    if (!updatedRow) {
      return c.json({ message: "League not found" }, HttpStatusCodes.NOT_FOUND);
    }
    // Entry fees are only refundable before play starts, matching the leave
    // and roster-removal rules. Surface Stripe failures so the manager knows
    // some refunds still need attention.
    const refundResult = leagueHasStarted(record)
      ? { failed: 0, refunded: 0 }
      : await refundSucceededLeaguePayments(db, c.env, updatedRow.id);
    if (updatedRow.operationMode === "autonomous") {
      queueLeagueSync(c, updatedRow.id);
    }
    return c.json(
      {
        ...(await buildLeagueResponse(db, updatedRow)),
        refundFailed: refundResult.failed,
        refunded: refundResult.refunded,
      },
      HttpStatusCodes.OK
    );
  })
  .post("/:id/schedule", requireAuth, async (c) => {
    // The legacy team round-robin scheduler is gone. Managers get a clear
    // pointer to the session scheduler; non-managers still hit the access
    // guard first so the route does not reveal whether a league exists.
    const db = createDb(c.env.DB);
    const manager = await getLeagueManager(
      db,
      c.req.param("id"),
      c.var.authSession.user.id
    );
    if (!manager.ok) {
      return c.json(
        { code: manager.code, message: manager.message },
        manager.status
      );
    }
    return c.json(
      {
        code: "USE_SESSION_SCHEDULER",
        message: "Organization leagues use the league session scheduler",
      },
      HttpStatusCodes.CONFLICT
    );
  });
