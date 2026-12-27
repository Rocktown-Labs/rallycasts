import { zValidator } from "@hono/zod-validator";
import { createDb } from "@rallycaststv/db";
import { user } from "@rallycaststv/db/schema/auth";
import {
  event,
  eventMatch,
  eventRegistration,
  venue,
  venueVisit,
} from "@rallycaststv/db/schema/domain";
import {
  league,
  leagueRosterMember,
  leagueSession,
} from "@rallycaststv/db/schema/leagues";
import {
  and,
  asc,
  between,
  desc,
  eq,
  gte,
  inArray,
  lte,
  or,
} from "drizzle-orm";
import { Hono } from "hono";
import * as HttpStatusCodes from "stoker/http-status-codes";
import { z } from "zod";

import {
  boundingBox,
  eventPhase,
  freshPresence,
  latestVenueByUser,
  PRESENCE_TTL_MS,
  MAX_GEOFENCE_RADIUS_METERS,
  pickActiveEvent,
  pickVenueInside,
} from "../lib/active-mode";
import type { AppEnv } from "../lib/types";
import { requireAuth } from "../middleware/auth";

const HOUR_MS = 3_600_000;
const PLAYERS_HERE_LIMIT = 12;
const PRESENCE_SCAN_LIMIT = 100;

const querySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
});

type PresenceStub = DurableObjectStub & {
  getActiveUsers: () => Promise<{ enteredAt: string; userId: string }[]>;
};

/**
 * Active Mode: what the app shows when a player is standing inside a
 * venue's geofence. One read returns the venue, the event or league night
 * happening there, the viewer's next match, and who else is here.
 */
export const activeModeRouter = new Hono<AppEnv>().get(
  "/",
  requireAuth,
  zValidator("query", querySchema),
  // oxlint-disable-next-line complexity -- One read assembles venue, event, league and presence context.
  async (c) => {
    const db = createDb(c.env.DB);
    const viewerId = c.var.authSession.user.id;
    const { lat, lng } = c.req.valid("query");
    const point = { latitude: lat, longitude: lng };
    const now = new Date();

    const box = boundingBox(point, MAX_GEOFENCE_RADIUS_METERS);
    const candidates = await db
      .select({
        city: venue.city,
        courtCount: venue.courtCount,
        id: venue.id,
        latitude: venue.latitude,
        longitude: venue.longitude,
        name: venue.name,
        venueType: venue.venueType,
      })
      .from(venue)
      .where(
        and(
          between(venue.latitude, box.minLat, box.maxLat),
          between(venue.longitude, box.minLng, box.maxLng)
        )
      )
      .limit(25);

    const here = pickVenueInside(point, candidates);
    if (!here) {
      return c.json(
        { serverTime: now.toISOString(), venue: null },
        HttpStatusCodes.OK
      );
    }

    // Events at this venue that are running now or start within 12 hours.
    const eventRows = await db
      .select({
        checkInMinutes: event.checkInMinutes,
        endsAt: event.endsAt,
        eventType: event.eventType,
        id: event.id,
        name: event.name,
        startsAt: event.startsAt,
      })
      .from(event)
      .where(
        and(
          eq(event.venueId, here.id),
          eq(event.status, "published"),
          lte(event.startsAt, new Date(now.getTime() + 12 * HOUR_MS)),
          gte(event.startsAt, new Date(now.getTime() - 72 * HOUR_MS))
        )
      )
      .orderBy(asc(event.startsAt))
      .limit(10);

    const registrations = eventRows.length
      ? await db
          .select({
            eventId: eventRegistration.eventId,
            status: eventRegistration.status,
          })
          .from(eventRegistration)
          .where(
            and(
              eq(eventRegistration.userId, viewerId),
              inArray(
                eventRegistration.eventId,
                eventRows.map((row) => row.id)
              )
            )
          )
      : [];
    const activeRegistrations = registrations.filter(
      (row) => row.status === "registered" || row.status === "checked_in"
    );
    const registeredIds = new Set(
      activeRegistrations.map((row) => row.eventId)
    );
    const activeEvent = pickActiveEvent(eventRows, registeredIds, now);

    let eventPayload = null;
    if (activeEvent) {
      const registration = activeRegistrations.find(
        (row) => row.eventId === activeEvent.id
      );
      const [match] = registration
        ? await db
            .select({
              courtLabel: eventMatch.courtLabel,
              id: eventMatch.id,
              playerOneUserId: eventMatch.playerOneUserId,
              playerTwoUserId: eventMatch.playerTwoUserId,
              round: eventMatch.round,
              scheduledAt: eventMatch.scheduledAt,
              sideOneLabel: eventMatch.sideOneLabel,
              sideTwoLabel: eventMatch.sideTwoLabel,
              status: eventMatch.status,
            })
            .from(eventMatch)
            .where(
              and(
                eq(eventMatch.eventId, activeEvent.id),
                inArray(eventMatch.status, ["scheduled", "in_progress"]),
                or(
                  eq(eventMatch.playerOneUserId, viewerId),
                  eq(eventMatch.playerTwoUserId, viewerId)
                )
              )
            )
            .orderBy(asc(eventMatch.round))
            .limit(1)
        : [];

      let opponentLabel: string | null = null;
      if (match) {
        const viewerIsOne = match.playerOneUserId === viewerId;
        const opponentId = viewerIsOne
          ? match.playerTwoUserId
          : match.playerOneUserId;
        opponentLabel = viewerIsOne ? match.sideTwoLabel : match.sideOneLabel;
        if (opponentId) {
          const [opponent] = await db
            .select({ name: user.name })
            .from(user)
            .where(eq(user.id, opponentId))
            .limit(1);
          opponentLabel = opponent?.name ?? opponentLabel;
        }
      }

      eventPayload = {
        checkInOpensAt: new Date(
          activeEvent.startsAt.getTime() -
            (activeEvent.checkInMinutes ?? 30) * 60_000
        ).toISOString(),
        endsAt: activeEvent.endsAt?.toISOString() ?? null,
        eventType: activeEvent.eventType,
        id: activeEvent.id,
        name: activeEvent.name,
        nextMatch: match
          ? {
              courtLabel: match.courtLabel,
              id: match.id,
              opponentLabel,
              round: match.round,
              scheduledAt: match.scheduledAt?.toISOString() ?? null,
              status: match.status,
            }
          : null,
        phase: eventPhase(activeEvent, now),
        startsAt: activeEvent.startsAt.toISOString(),
        viewer: {
          checkedIn: registration?.status === "checked_in",
          registered: Boolean(registration),
        },
      };
    }

    // The viewer's league night at this venue (staffed or park league).
    const [session] = await db
      .select({
        joinCode: league.joinCode,
        leagueId: league.id,
        leagueName: league.name,
        scheduledAt: leagueSession.scheduledAt,
        sessionId: leagueSession.id,
        sessionNumber: leagueSession.sessionNumber,
        status: leagueSession.status,
      })
      .from(leagueSession)
      .innerJoin(league, eq(league.id, leagueSession.leagueId))
      .innerJoin(
        leagueRosterMember,
        and(
          eq(leagueRosterMember.leagueId, league.id),
          eq(leagueRosterMember.userId, viewerId),
          eq(leagueRosterMember.active, true)
        )
      )
      .where(
        and(
          eq(league.venueId, here.id),
          inArray(leagueSession.status, ["scheduled", "check_in", "active"]),
          between(
            leagueSession.scheduledAt,
            new Date(now.getTime() - 6 * HOUR_MS),
            new Date(now.getTime() + 12 * HOUR_MS)
          )
        )
      )
      .orderBy(asc(leagueSession.scheduledAt))
      .limit(1);

    // Who else is here right now (players who tapped "I'm here").
    let presence: { enteredAt: string; userId: string }[] = [];
    if (c.env.VENUE_PRESENCE) {
      try {
        const stub = c.env.VENUE_PRESENCE.get(
          c.env.VENUE_PRESENCE.idFromName(here.id)
        ) as PresenceStub;
        presence = freshPresence(await stub.getActiveUsers(), now);
      } catch (error) {
        console.warn("Active mode presence read failed:", error);
      }
    }
    // Checking in at another park does not clear this one, so keep only
    // players whose latest visit is still at this park.
    if (presence.length > 0) {
      const visits = await db
        .select({
          enteredAt: venueVisit.enteredAt,
          exitedAt: venueVisit.exitedAt,
          userId: venueVisit.userId,
          venueId: venueVisit.venueId,
        })
        .from(venueVisit)
        .where(
          and(
            inArray(
              venueVisit.userId,
              presence
                .slice(0, PRESENCE_SCAN_LIMIT)
                .map((entry) => entry.userId)
            ),
            gte(venueVisit.enteredAt, new Date(now.getTime() - PRESENCE_TTL_MS))
          )
        )
        .orderBy(desc(venueVisit.enteredAt))
        .limit(PRESENCE_SCAN_LIMIT * 4);
      const latest = latestVenueByUser(visits);
      presence = presence.filter((entry) => {
        const visit = latest.get(entry.userId);
        return !visit || (visit.venueId === here.id && !visit.exitedAt);
      });
    }
    const viewerHere = presence.some((entry) => entry.userId === viewerId);
    const others = presence
      .filter((entry) => entry.userId !== viewerId)
      .toSorted((a, b) => b.enteredAt.localeCompare(a.enteredAt));
    const shown = others.slice(0, PLAYERS_HERE_LIMIT);
    const people = shown.length
      ? await db
          .select({
            id: user.id,
            image: user.image,
            name: user.name,
            username: user.username,
          })
          .from(user)
          .where(
            inArray(
              user.id,
              shown.map((entry) => entry.userId)
            )
          )
      : [];
    const byId = new Map(people.map((person) => [person.id, person]));
    const playersHere = shown.flatMap((entry) => {
      const person = byId.get(entry.userId);
      return person ? [{ ...person, enteredAt: entry.enteredAt }] : [];
    });

    return c.json(
      {
        event: eventPayload,
        league: session
          ? {
              id: session.leagueId,
              joinCode: session.joinCode,
              name: session.leagueName,
              scheduledAt: session.scheduledAt.toISOString(),
              sessionId: session.sessionId,
              sessionNumber: session.sessionNumber,
              status: session.status,
            }
          : null,
        playersHere,
        playersHereCount: others.length,
        serverTime: now.toISOString(),
        venue: {
          city: here.city,
          courtCount: here.courtCount,
          distanceMeters: here.distanceMeters,
          id: here.id,
          name: here.name,
          venueType: here.venueType,
        },
        viewerHere,
      },
      HttpStatusCodes.OK
    );
  }
);
