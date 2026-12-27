import { createDb } from "@rallycaststv/db";
import { user as userTable } from "@rallycaststv/db/schema/auth";
import {
  event,
  eventMatch,
  eventRegistration,
} from "@rallycaststv/db/schema/domain";
import {
  league,
  leaguePost,
  leagueSession,
  leagueTeam,
} from "@rallycaststv/db/schema/leagues";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { Hono } from "hono";
import type { Context } from "hono";
import * as HttpStatusCodes from "stoker/http-status-codes";
import { z } from "zod";

import {
  runInBackground,
  scheduleEventLifecycle,
  syncEventSearch,
} from "../../lib/event-lifecycle";
import { buildEventMatchInsertStatements } from "../../lib/event-matches";
import { createId } from "../../lib/ids";
import { getLeagueManager } from "../../lib/league/access";
import { EVENT_REGISTRATION_INSERT_CHUNK } from "../../lib/league/chunks";
import {
  asBatch,
  chunkedInsertStatements,
  computeAndPersistStandings,
  loadStandingsSource,
} from "../../lib/league/persist-standings";
import {
  buildPlayoffEntrants,
  buildSeededPlayoffBracket,
  selectPlayoffField,
} from "../../lib/league/playoffs";
import type {
  PlayoffEntrant,
  PlayoffTeamInfo,
} from "../../lib/league/playoffs";
import { resolvePoolQualifiers } from "../../lib/league/pool-playoffs";
import { computeSeasonStandings } from "../../lib/league/standings";
import type { AppEnv } from "../../lib/types";
import { requireAuth } from "../../middleware/auth";
import {
  accessErrorBody,
  divisionNotFound,
  errorBody,
  findDivision,
  readJsonBody,
} from "./route-helpers";
import { parseCourtLabels, validationFailureBody } from "./shared";

const seedPlayoffsSchema = z.object({
  courtLabels: z
    .array(z.string().trim().min(1).max(40))
    .min(1)
    .max(50)
    .optional(),
  divisionId: z.string().min(1).optional(),
  includeIneligible: z.boolean().optional(),
  name: z.string().trim().min(1).max(160).optional(),
  perPool: z.number().int().default(2),
  publish: z.boolean().optional(),
  qualifierMode: z.enum(["overall", "pool_top_n"]).default("overall"),
  qualifiers: z.number().int().min(2).max(64).optional(),
  replaceExisting: z.boolean().optional(),
  startAt: z.iso.datetime({ offset: true }),
  venueId: z.string().min(1).optional(),
});

const previewQuerySchema = z.object({
  divisionId: z.string().min(1).optional(),
  includeIneligible: z.enum(["0", "1", "true", "false"]).default("false"),
  perPool: z
    .string()
    .regex(/^-?\d+$/u, "perPool must be an integer between 1 and 8.")
    .optional(),
  qualifierMode: z.enum(["overall", "pool_top_n"]).default("overall"),
  qualifiers: z
    .string()
    .regex(/^-?\d+$/u, "qualifiers must be an integer between 2 and 64.")
    .optional(),
});

const statusForPlayoffError = (code: string): 400 | 422 => {
  if (code === "NOT_ENOUGH_ELIGIBLE") {
    return HttpStatusCodes.BAD_REQUEST;
  }
  return 422;
};

const perPoolInvalid = (perPool: unknown) =>
  errorBody("PER_POOL_INVALID", "perPool must be an integer between 1 and 8.", {
    perPool,
  });

const loadPlayoffTeams = async (
  db: ReturnType<typeof createDb>,
  leagueId: string
): Promise<Map<string, PlayoffTeamInfo>> => {
  const teamRows = await db
    .select({
      captainUserId: leagueTeam.captainUserId,
      id: leagueTeam.id,
      name: leagueTeam.name,
    })
    .from(leagueTeam)
    .where(eq(leagueTeam.leagueId, leagueId));
  return new Map(
    teamRows.map((team) => [
      team.id,
      { captainUserId: team.captainUserId, name: team.name },
    ])
  );
};

const rowKey = (poolLabel: string, subjectId: string) =>
  `${poolLabel}\u0000${subjectId}`;

const waitUntil = (c: Context<AppEnv>, promise: Promise<unknown>) =>
  runInBackground(c, promise);

export const playoffsRouter = new Hono<AppEnv>()
  .get("/:id/playoffs", requireAuth, async (c) => {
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
    if (!record.playoffEventId) {
      return c.json({ playoff: null }, HttpStatusCodes.OK);
    }
    const [eventRow] = await db
      .select()
      .from(event)
      .where(eq(event.id, record.playoffEventId))
      .limit(1);
    if (!eventRow) {
      return c.json({ playoff: null }, HttpStatusCodes.OK);
    }
    return c.json(
      {
        playoff: {
          event: {
            id: eventRow.id,
            name: eventRow.name,
            slug: null,
            startsAt: eventRow.startsAt,
            status: eventRow.status,
          },
          eventId: eventRow.id,
          seededAt: record.playoffSeededAt
            ? record.playoffSeededAt.toISOString()
            : null,
        },
      },
      HttpStatusCodes.OK
    );
  })
  // oxlint-disable-next-line complexity -- Preview resolves both qualifier modes and validation branches.
  .get("/:id/playoffs/qualifiers-preview", requireAuth, async (c) => {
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
    const parsed = previewQuerySchema.safeParse({
      divisionId: c.req.query("divisionId") || undefined,
      includeIneligible: c.req.query("includeIneligible") ?? "false",
      perPool: c.req.query("perPool") || undefined,
      qualifierMode: c.req.query("qualifierMode") ?? "overall",
      qualifiers: c.req.query("qualifiers") || undefined,
    });
    if (!parsed.success) {
      return c.json(validationFailureBody(parsed.error.issues), 400);
    }
    const query = parsed.data;
    let perPool = 2;
    if (query.perPool !== undefined) {
      const value = Number(query.perPool);
      if (!Number.isInteger(value) || value < 1 || value > 8) {
        return c.json(perPoolInvalid(query.perPool), 422);
      }
      perPool = value;
    }
    let effectiveQualifiers = 4;
    if (query.qualifiers !== undefined) {
      const value = Number(query.qualifiers);
      if (!Number.isInteger(value) || value < 2 || value > 64) {
        return c.json(
          errorBody(
            "VALIDATION_ERROR",
            "qualifiers must be an integer between 2 and 64.",
            { qualifiers: query.qualifiers }
          ),
          400
        );
      }
      effectiveQualifiers = value;
    }
    const divisionId = query.divisionId ?? null;
    if (divisionId) {
      const division = await findDivision(db, record.id, divisionId);
      if (!division) {
        return c.json(divisionNotFound(), HttpStatusCodes.NOT_FOUND);
      }
    }
    const includeIneligible =
      query.includeIneligible === "1" || query.includeIneligible === "true";
    const teams = await loadPlayoffTeams(db, record.id);
    const resolveTeam = (teamId: string) => teams.get(teamId) ?? null;

    if (query.qualifierMode === "pool_top_n") {
      const resolved = await resolvePoolQualifiers({
        db,
        divisionId,
        includeIneligible,
        perPool,
        record,
      });
      if (!resolved.ok) {
        return c.json(
          errorBody(resolved.code, resolved.message, resolved.details),
          statusForPlayoffError(resolved.code)
        );
      }
      const selected = new Set(
        resolved.qualifiers.map(
          (qualifier) => `${qualifier.poolLabel}\u0000${qualifier.subjectId}`
        )
      );
      const standingById = new Map(
        resolved.standings.map((standing) => [standing.subjectId, standing])
      );
      const rowByKey = new Map(
        resolved.poolRows.flatMap((pool) =>
          pool.rows.map((row) => [rowKey(pool.poolLabel, row.subjectId), row])
        )
      );
      const qualifiers = resolved.qualifiers.map((qualifier) => {
        const standing = standingById.get(qualifier.subjectId);
        const isTeam = standing?.subjectType === "team";
        const team = isTeam ? teams.get(qualifier.subjectId) : null;
        const row = rowByKey.get(
          rowKey(qualifier.poolLabel, qualifier.subjectId)
        );
        return {
          displayName:
            row?.displayName ?? standing?.displayName ?? qualifier.subjectId,
          poolLabel: qualifier.poolLabel,
          rankInPool: qualifier.rankInPool,
          representativeUserId: isTeam
            ? (team?.captainUserId ?? null)
            : qualifier.subjectId,
          subjectId: qualifier.subjectId,
          teamId: isTeam ? qualifier.subjectId : null,
        };
      });
      return c.json(
        {
          perPool,
          pools: resolved.poolRows.map((pool) => ({
            poolLabel: pool.poolLabel,
            rows: pool.rows.map((row) => ({
              avgPointDiff: row.avgPointDiff,
              displayName: row.displayName,
              eligible: row.eligible,
              losses: row.losses,
              pointsFor: row.pointsFor,
              qualifying: selected.has(rowKey(pool.poolLabel, row.subjectId)),
              rankInPool: row.rankInPool,
              subjectId: row.subjectId,
              winPct: row.winPct,
              wins: row.wins,
            })),
          })),
          qualifierMode: query.qualifierMode,
          qualifiers,
          session: {
            id: resolved.session.id,
            poolCount: resolved.pools.length,
            scheduledAt: resolved.session.scheduledAt.toISOString(),
            weekNumber: resolved.session.weekNumber,
          },
          totalQualifiers: resolved.totalQualifiers,
        },
        HttpStatusCodes.OK
      );
    }

    const { source } = await loadStandingsSource(db, record);
    const standings = computeSeasonStandings(source);
    const field = selectPlayoffField({
      divisionId,
      includeIneligible,
      qualifiers: effectiveQualifiers,
      resolveTeam,
      standings,
    });
    if (!field.ok) {
      return c.json(
        errorBody(field.code, field.message, field.details),
        statusForPlayoffError(field.code)
      );
    }
    return c.json(
      {
        perPool,
        pools: [],
        qualifierMode: query.qualifierMode,
        qualifiers: field.value.map((entrant) => ({
          displayName: entrant.label,
          poolLabel: null,
          rankInPool: null,
          representativeUserId: entrant.representativeUserId,
          subjectId: entrant.subjectId,
          teamId: entrant.teamId,
        })),
        session: null,
        totalQualifiers: field.value.length,
      },
      HttpStatusCodes.OK
    );
  })
  // oxlint-disable-next-line complexity -- Seeding validates many request branches in one transaction.
  .post("/:id/playoffs", requireAuth, async (c) => {
    const parsed = seedPlayoffsSchema.safeParse(await readJsonBody(c.req));
    if (!parsed.success) {
      return c.json(validationFailureBody(parsed.error.issues), 400);
    }
    const input = parsed.data;
    const db = createDb(c.env.DB);
    const userId = c.var.authSession.user.id;
    const access = await getLeagueManager(db, c.req.param("id"), userId);
    if (!access.ok) {
      return c.json(accessErrorBody(access), access.status);
    }
    const record = access.league;
    if (input.divisionId) {
      const division = await findDivision(db, record.id, input.divisionId);
      if (!division) {
        return c.json(divisionNotFound(), HttpStatusCodes.NOT_FOUND);
      }
    }
    if (record.status !== "active" && record.status !== "playoffs") {
      return c.json(
        errorBody(
          "LEAGUE_LOCKED",
          "Playoffs can only be seeded for an active league"
        ),
        HttpStatusCodes.CONFLICT
      );
    }
    if (!record.playoffEventId && record.playoffSeededAt) {
      // A previous seed request is mid-flight (claim written, bracket batch not
      // committed yet); reject instead of racing it to create a second bracket.
      return c.json(
        errorBody(
          "PLAYOFF_ALREADY_SEEDED",
          "This league already has a seeded playoff bracket"
        ),
        HttpStatusCodes.CONFLICT
      );
    }
    let existingDraftEventId: string | null = null;
    if (record.playoffEventId) {
      const [existingEvent] = await db
        .select()
        .from(event)
        .where(eq(event.id, record.playoffEventId))
        .limit(1);
      if (existingEvent) {
        if (!input.replaceExisting) {
          return c.json(
            errorBody(
              "PLAYOFF_ALREADY_SEEDED",
              "This league already has a seeded playoff bracket",
              { eventId: record.playoffEventId }
            ),
            HttpStatusCodes.CONFLICT
          );
        }
        const lockedMatches = await db
          .select({ id: eventMatch.id })
          .from(eventMatch)
          .where(
            and(
              eq(eventMatch.eventId, existingEvent.id),
              inArray(eventMatch.status, ["completed", "in_progress"])
            )
          )
          .limit(1);
        if (existingEvent.status !== "draft" || lockedMatches.length > 0) {
          return c.json(
            errorBody(
              "PLAYOFF_EVENT_LOCKED",
              "Only a draft playoff event without played matches can be replaced",
              { eventId: record.playoffEventId }
            ),
            HttpStatusCodes.CONFLICT
          );
        }
        existingDraftEventId = existingEvent.id;
      }
    }
    const resolvedVenueId = input.venueId ?? record.venueId ?? null;
    if (input.publish === true && !resolvedVenueId) {
      return c.json(
        errorBody("VENUE_REQUIRED", "Published playoff events require a venue"),
        HttpStatusCodes.BAD_REQUEST
      );
    }

    const teams = await loadPlayoffTeams(db, record.id);
    const resolveTeam = (teamId: string) => teams.get(teamId) ?? null;
    let entrants: PlayoffEntrant[];
    let effectiveQualifiers: number;
    if (input.qualifierMode === "pool_top_n") {
      const resolved = await resolvePoolQualifiers({
        db,
        divisionId: input.divisionId ?? null,
        includeIneligible: input.includeIneligible === true,
        perPool: input.perPool,
        record,
      });
      if (!resolved.ok) {
        return c.json(
          errorBody(resolved.code, resolved.message, resolved.details),
          statusForPlayoffError(resolved.code)
        );
      }
      const standingById = new Map(
        resolved.standings.map((standing) => [standing.subjectId, standing])
      );
      const rowByKey = new Map(
        resolved.poolRows.flatMap((pool) =>
          pool.rows.map((row) => [
            `${pool.poolLabel}\u0000${row.subjectId}`,
            row,
          ])
        )
      );
      const mapped = buildPlayoffEntrants({
        candidates: resolved.qualifiers.map((qualifier) => {
          const standing = standingById.get(qualifier.subjectId);
          const row = rowByKey.get(
            `${qualifier.poolLabel}\u0000${qualifier.subjectId}`
          );
          return {
            displayName:
              row?.displayName ?? standing?.displayName ?? qualifier.subjectId,
            subjectId: qualifier.subjectId,
            subjectType: standing?.subjectType ?? "team",
          };
        }),
        resolveTeam,
      });
      if (!mapped.ok) {
        return c.json(
          errorBody(mapped.code, mapped.message, mapped.details),
          statusForPlayoffError(mapped.code)
        );
      }
      entrants = mapped.value;
      effectiveQualifiers = resolved.totalQualifiers;
    } else {
      effectiveQualifiers = input.qualifiers ?? 4;
      const standings = await computeAndPersistStandings(db, record);
      const field = selectPlayoffField({
        divisionId: input.divisionId ?? null,
        includeIneligible: input.includeIneligible === true,
        qualifiers: effectiveQualifiers,
        resolveTeam,
        standings,
      });
      if (!field.ok) {
        return c.json(
          errorBody(field.code, field.message, field.details),
          statusForPlayoffError(field.code)
        );
      }
      entrants = field.value;
    }
    const representativeIds = entrants.map(
      (entrant) => entrant.representativeUserId
    );
    const knownUsers =
      representativeIds.length > 0
        ? await db
            .select({ id: userTable.id })
            .from(userTable)
            .where(inArray(userTable.id, representativeIds))
        : [];
    const knownIds = new Set(knownUsers.map((row) => row.id));
    const missing = entrants.find(
      (entrant) => !knownIds.has(entrant.representativeUserId)
    );
    if (missing) {
      return c.json(
        errorBody(
          "SEED_CONFLICT",
          "A seeded entrant could not be resolved to a player account",
          { seed: missing.seed }
        ),
        422
      );
    }

    const now = new Date();
    const eventId = createId();
    const startAt = new Date(input.startAt);
    const courtLabels = input.courtLabels?.length
      ? input.courtLabels
      : parseCourtLabels(record.courtLabelsJson);
    const eventRow: typeof event.$inferInsert = {
      bracketType: "single_elimination",
      brandingJson: null,
      capacity: effectiveQualifiers,
      checkInMinutes: 30,
      courtLabelsJson: JSON.stringify(courtLabels),
      createdAt: now,
      currency: "usd",
      description: `Top ${effectiveQualifiers} from ${record.name} — auto-seeded from final standings.`,
      endsAt: null,
      entryFeeCents: 0,
      eventType: "league",
      hostLabel: null,
      hostType: "organizer",
      id: eventId,
      name: input.name ?? `${record.name} Playoffs`,
      organizationId: record.organizationId,
      organizerUserId: userId,
      refundPolicy:
        "Full refund before registration closes; automatic refund if cancelled.",
      registrationDeadline: null,
      startsAt: startAt,
      status: input.publish === true ? "published" : "draft",
      updatedAt: now,
      venueId: resolvedVenueId,
    };
    const registrationRows: (typeof eventRegistration.$inferInsert)[] =
      entrants.map((entrant, index) => ({
        createdAt: now,
        eventId,
        id: createId(),
        paidAmountCents: 0,
        paymentStatus: "not_required",
        seed: index + 1,
        status: "registered",
        updatedAt: now,
        userId: entrant.representativeUserId,
      }));
    const bracketMatches = buildSeededPlayoffBracket({
      courtLabels,
      createId,
      entrants,
      eventId,
      now,
      startAt,
    });
    const matchRows: (typeof eventMatch.$inferInsert)[] = bracketMatches.map(
      (match) => ({
        courtLabel: match.courtLabel,
        createdAt: match.createdAt,
        eventId,
        id: match.id,
        playerOneUserId: match.playerOneUserId,
        playerTwoUserId: match.playerTwoUserId,
        round: match.round,
        scheduledAt: match.scheduledAt,
        sideOneLabel: match.sideOneLabel,
        sideOneTeamId: match.sideOneTeamId,
        sideTwoLabel: match.sideTwoLabel,
        sideTwoTeamId: match.sideTwoTeamId,
        status: match.status,
        updatedAt: now,
        winnerUserId: match.winnerUserId,
      })
    );

    const openSessions = await db
      .select({ id: leagueSession.id })
      .from(leagueSession)
      .where(
        and(
          eq(leagueSession.leagueId, record.id),
          inArray(leagueSession.status, ["scheduled", "check_in", "active"])
        )
      )
      .limit(1);
    // Status moves to playoffs only when no session is still open.
    const nextStatus = openSessions.length === 0 ? "playoffs" : record.status;
    const statements: unknown[] = [];
    if (existingDraftEventId) {
      // Delete the old draft's children first, but keep deleting the event row
      // until after league.playoff_event_id moves off it (the FK is ON DELETE
      // SET NULL, which would null the pointer before the CAS below).
      statements.push(
        db
          .delete(eventMatch)
          .where(eq(eventMatch.eventId, existingDraftEventId)),
        db
          .delete(eventRegistration)
          .where(eq(eventRegistration.eventId, existingDraftEventId))
      );
    }
    statements.push(
      db.insert(event).values(eventRow),
      ...chunkedInsertStatements(
        db,
        eventRegistration,
        registrationRows,
        EVENT_REGISTRATION_INSERT_CHUNK
      ),
      ...buildEventMatchInsertStatements(db, matchRows)
    );
    const claimIndex = statements.length;
    statements.push(
      db
        .update(league)
        .set({
          playoffEventId: eventId,
          playoffSeededAt: now,
          status: nextStatus,
          updatedAt: now,
          updatedByUserId: userId,
        })
        .where(
          and(
            eq(league.id, record.id),
            record.playoffEventId
              ? eq(league.playoffEventId, record.playoffEventId)
              : isNull(league.playoffEventId),
            record.playoffSeededAt
              ? eq(league.playoffSeededAt, record.playoffSeededAt)
              : isNull(league.playoffSeededAt)
          )
        )
        .returning({ id: league.id })
    );
    if (existingDraftEventId) {
      statements.push(
        db.delete(event).where(eq(event.id, existingDraftEventId))
      );
    }
    const batchResults = (await db.batch(asBatch(statements))) as unknown[];
    const [linked] = (batchResults[claimIndex] ?? []) as { id: string }[];
    if (!linked) {
      // A concurrent seeding request won the compare-and-set inside the batch;
      // remove the event and bracket this request inserted so nothing is
      // orphaned.
      await db.batch(
        asBatch([
          db.delete(eventMatch).where(eq(eventMatch.eventId, eventId)),
          db
            .delete(eventRegistration)
            .where(eq(eventRegistration.eventId, eventId)),
          db.delete(event).where(eq(event.id, eventId)),
        ])
      );
      return c.json(
        errorBody(
          "PLAYOFF_ALREADY_SEEDED",
          "This league already has a seeded playoff bracket"
        ),
        HttpStatusCodes.CONFLICT
      );
    }
    const postId = `lpost_playoff_${eventId}`;
    let announcementPostId: string | null = null;
    try {
      const inserted = await db
        .insert(leaguePost)
        .values({
          authorUserId: userId,
          bodyCopy: `${record.name} playoffs are set: ${entrants.length} ${entrants.length === 1 ? "entrant" : "entrants"} seeded. View the league page for the bracket.`,
          createdAt: now,
          id: postId,
          leagueId: record.id,
          matchupId: null,
          postType: "announcement",
          videoPlaybackUrl: null,
        })
        .onConflictDoNothing()
        .returning({ id: leaguePost.id });
      announcementPostId = inserted.length > 0 ? postId : null;
    } catch {
      console.error({
        event: "league_playoff_autopost_failed",
        eventId,
        leagueId: record.id,
      });
      announcementPostId = null;
    }
    const [created] = await db
      .select()
      .from(event)
      .where(eq(event.id, eventId))
      .limit(1);
    if (input.publish === true && created) {
      waitUntil(c, scheduleEventLifecycle(c.env.EVENT_ACTIVITY_QUEUE, created));
      await syncEventSearch(c, db, created);
    }
    let rounds = 0;
    for (const match of bracketMatches) {
      rounds = Math.max(rounds, match.round);
    }
    return c.json(
      {
        announcementPostId,
        bracket: { matchesCount: matchRows.length, rounds },
        event: created ?? eventRow,
        perPool: input.perPool,
        qualifierMode: input.qualifierMode,
        qualifiers: effectiveQualifiers,
        seeded: entrants,
      },
      HttpStatusCodes.CREATED
    );
  });
