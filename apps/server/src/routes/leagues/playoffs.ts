import { createDb } from "@rallycaststv/db";
import { user as userTable } from "@rallycaststv/db/schema/auth";
import {
  event,
  eventMatch,
  eventRegistration,
} from "@rallycaststv/db/schema/domain";
import {
  league,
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
} from "../../lib/league/persist-standings";
import {
  buildSeededPlayoffBracket,
  selectPlayoffField,
} from "../../lib/league/playoffs";
import type { PlayoffTeamInfo } from "../../lib/league/playoffs";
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
  publish: z.boolean().optional(),
  qualifiers: z.number().int().min(2).max(64).default(4),
  replaceExisting: z.boolean().optional(),
  startAt: z.iso.datetime({ offset: true }),
  venueId: z.string().min(1).optional(),
});

const statusForPlayoffError = (code: string): 400 | 422 => {
  if (code === "NOT_ENOUGH_ELIGIBLE") {
    return HttpStatusCodes.BAD_REQUEST;
  }
  return 422;
};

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

    const standings = await computeAndPersistStandings(db, record);
    const teams = await loadPlayoffTeams(db, record.id);
    const field = selectPlayoffField({
      divisionId: input.divisionId ?? null,
      includeIneligible: input.includeIneligible === true,
      qualifiers: input.qualifiers,
      resolveTeam: (teamId) => teams.get(teamId) ?? null,
      standings,
    });
    if (!field.ok) {
      return c.json(
        errorBody(field.code, field.message, field.details),
        statusForPlayoffError(field.code)
      );
    }
    const entrants = field.value;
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
      capacity: input.qualifiers,
      checkInMinutes: 30,
      courtLabelsJson: JSON.stringify(courtLabels),
      createdAt: now,
      currency: "usd",
      description: `Top ${input.qualifiers} from ${record.name} — auto-seeded from final standings.`,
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
        bracket: { matchesCount: matchRows.length, rounds },
        event: created ?? eventRow,
        seeded: entrants,
      },
      HttpStatusCodes.CREATED
    );
  });
