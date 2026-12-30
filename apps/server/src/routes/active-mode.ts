import { zValidator } from "@hono/zod-validator";
import { createDb } from "@rallycaststv/db";
import { user } from "@rallycaststv/db/schema/auth";
import {
  casterProfile,
  castingJob,
  castingJobOffer,
  event,
  eventMatch,
  eventRegistration,
  eventScoreSubmission,
  friendship,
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
  gt,
  gte,
  inArray,
  isNull,
  lte,
  ne,
  notInArray,
} from "drizzle-orm";
import { Hono } from "hono";
import * as HttpStatusCodes from "stoker/http-status-codes";
import { z } from "zod";

import {
  boundingBox,
  busyByHour,
  CASTER_HOURLY_CENTS,
  CASTER_MAX_HOURS,
  casterPrice,
  TOURNAMENT_BLOCK_HOURS,
  TOURNAMENT_MAX_BLOCKS,
  distanceMeters,
  eventPhase,
  freshPresence,
  latestVenueByUser,
  MAX_GEOFENCE_RADIUS_METERS,
  matchRecord,
  METERS_PER_MILE,
  pickActiveEvent,
  pickVenueInside,
  PRESENCE_TTL_MS,
  stillInside,
  tournamentState,
} from "../lib/active-mode";
import {
  insertWithOrderCode,
  MAX_TIP_CENTS,
  makeMeetupCode,
  makeOrderCode,
} from "../lib/casting-orders";
import { createId } from "../lib/ids";
import { createNotification } from "../lib/notifications";
import type { AppEnv } from "../lib/types";
import { requireAuth } from "../middleware/auth";

type Db = ReturnType<typeof createDb>;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const PLAYERS_HERE_LIMIT = 12;
const PRESENCE_SCAN_LIMIT = 100;
const EVENT_MATCH_LIMIT = 300;
const COURTS_LIMIT = 8;
const LOOKING_MS = 45 * 60_000;
const LOOKING_PING_LIMIT = 25;
const CASTER_OFFER_LIMIT = 10;
/** Widest service area we search; each caster's own radius still applies. */
const MAX_CASTER_REACH_MILES = 100;
const BUSY_HISTORY_DAYS = 28;
const UPCOMING_DAYS = 30;
const CLOSED_JOB_STATUSES = [
  "cancelled",
  "completed",
  "declined",
  "failed",
] as const;

const pointSchema = {
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
};

const querySchema = z.object({
  ...pointSchema,
  /** "1" when the player hid Active Mode for today: don't count them here. */
  ghost: z.enum(["0", "1"]).optional(),
  tz: z.string().max(64).optional(),
});

const lookingSchema = z.object({
  ...pointSchema,
  matchMode: z.enum(["doubles", "singles"]).default("doubles"),
  on: z.boolean(),
  venueId: z.string().min(1),
});

const casterRequestSchema = z.object({
  ...pointSchema,
  /** The court number the player typed; omitted means "Not sure". */
  courtLabel: z.string().trim().min(1).max(20).optional(),
  eventId: z.string().min(1).optional(),
  hours: z
    .number()
    .int()
    .min(1)
    .max(
      Math.max(CASTER_MAX_HOURS, TOURNAMENT_BLOCK_HOURS * TOURNAMENT_MAX_BLOCKS)
    )
    .optional(),
  matchId: z.string().min(1).optional(),
  mode: z.enum(["record", "live"]).default("record"),
  package: z.enum(["hourly", "tournament"]),
  /** Optional tip on top of the RallyCasts price, all of it to the caster. */
  tipCents: z.number().int().min(0).max(MAX_TIP_CENTS).default(0),
  venueId: z.string().min(1),
});

interface PresenceEntry {
  enteredAt: string;
  lastSeenAt?: string;
  lookingUntil?: string;
  matchMode?: "doubles" | "singles";
  userId: string;
}

type PresenceStub = DurableObjectStub & {
  getActiveUsers: () => Promise<PresenceEntry[]>;
  heartbeat: (userId: string) => Promise<{ count: number; entered: boolean }>;
  setLooking: (
    userId: string,
    until: string | null,
    matchMode: "doubles" | "singles"
  ) => Promise<{ started: boolean }>;
  userExited: (userId: string) => Promise<{ count: number }>;
};

const presenceStub = (env: AppEnv["Bindings"], venueId: string) =>
  env.VENUE_PRESENCE
    ? (env.VENUE_PRESENCE.get(
        env.VENUE_PRESENCE.idFromName(venueId)
      ) as PresenceStub)
    : null;

const venueColumns = {
  city: venue.city,
  courtCount: venue.courtCount,
  id: venue.id,
  latitude: venue.latitude,
  longitude: venue.longitude,
  name: venue.name,
  venueType: venue.venueType,
};

/** The venue the point is inside, or null. */
const findVenueAt = async (db: Db, point: { lat: number; lng: number }) => {
  const location = { latitude: point.lat, longitude: point.lng };
  const box = boundingBox(location, MAX_GEOFENCE_RADIUS_METERS);
  const candidates = await db
    .select(venueColumns)
    .from(venue)
    .where(
      and(
        between(venue.latitude, box.minLat, box.maxLat),
        between(venue.longitude, box.minLng, box.maxLng)
      )
    )
    .limit(25);
  return pickVenueInside(location, candidates);
};

/** The venue, only when the point is inside its geofence. */
const standingAt = async (
  db: Db,
  venueId: string,
  point: { lat: number; lng: number }
) => {
  const [row] = await db
    .select(venueColumns)
    .from(venue)
    .where(eq(venue.id, venueId))
    .limit(1);
  if (!row) {
    return null;
  }
  return pickVenueInside({ latitude: point.lat, longitude: point.lng }, [row]);
};

const namesFor = async (db: Db, ids: Iterable<string | null>) => {
  const unique = [
    ...new Set([...ids].filter((id): id is string => Boolean(id))),
  ];
  if (unique.length === 0) {
    return new Map<string, string>();
  }
  const rows = await db
    .select({ id: user.id, name: user.name })
    .from(user)
    .where(inArray(user.id, unique.slice(0, 400)));
  return new Map(rows.map((row) => [row.id, row.name]));
};

type MatchRow = typeof eventMatch.$inferSelect;

const sideName = (
  match: MatchRow,
  side: "one" | "two",
  names: Map<string, string>
) => {
  const userId = side === "one" ? match.playerOneUserId : match.playerTwoUserId;
  const label = side === "one" ? match.sideOneLabel : match.sideTwoLabel;
  return (userId ? names.get(userId) : null) ?? label ?? null;
};

const scoreFor = (match: MatchRow) =>
  match.playerOneScore === null || match.playerTwoScore === null
    ? null
    : { playerOne: match.playerOneScore, playerTwo: match.playerTwoScore };

/** Live match first, else the next one, for each court. */
const courtBoard = (matches: MatchRow[]) => {
  const byCourt = new Map<string, MatchRow>();
  const live = (row: MatchRow) => (row.status === "in_progress" ? 0 : 1);
  const ranked = matches
    .filter(
      (match) =>
        match.courtLabel &&
        (match.status === "in_progress" || match.status === "scheduled")
    )
    .toSorted((a, b) => live(a) - live(b) || a.round - b.round);
  for (const match of ranked) {
    const court = match.courtLabel ?? "";
    if (!byCourt.has(court)) {
      byCourt.set(court, match);
    }
  }
  return [...byCourt.values()]
    .toSorted((a, b) =>
      (a.courtLabel ?? "").localeCompare(b.courtLabel ?? "", undefined, {
        numeric: true,
      })
    )
    .slice(0, COURTS_LIMIT);
};

/** Round robin standings: most wins first, then fewest losses. */
const roundRobinStandings = (matches: MatchRow[]) => {
  const table = new Map<string, { losses: number; wins: number }>();
  const row = (userId: string) => {
    const existing = table.get(userId) ?? { losses: 0, wins: 0 };
    table.set(userId, existing);
    return existing;
  };
  for (const match of matches) {
    for (const userId of [match.playerOneUserId, match.playerTwoUserId]) {
      if (userId) {
        row(userId);
      }
    }
    if (match.status !== "completed" || !match.winnerUserId) {
      continue;
    }
    const loser =
      match.winnerUserId === match.playerOneUserId
        ? match.playerTwoUserId
        : match.playerOneUserId;
    row(match.winnerUserId).wins += 1;
    if (loser) {
      row(loser).losses += 1;
    }
  }
  return [...table.entries()]
    .map(([userId, record]) => ({ userId, ...record }))
    .toSorted((a, b) => b.wins - a.wins || a.losses - b.losses);
};

interface ActiveEventRow {
  bracketType: string;
  checkInMinutes: number | null;
  endsAt: Date | null;
  eventType: string;
  id: string;
  name: string;
  startsAt: Date;
  status: string;
}

/** Everything a player needs about the tournament they are standing at. */
const loadEventContext = async (
  db: Db,
  activeEvent: ActiveEventRow,
  registrationStatus: string | null,
  viewerId: string,
  now: Date
) => {
  const matches = await db
    .select()
    .from(eventMatch)
    .where(eq(eventMatch.eventId, activeEvent.id))
    .orderBy(asc(eventMatch.round))
    .limit(EVENT_MATCH_LIMIT);
  const isMine = (match: MatchRow) =>
    match.playerOneUserId === viewerId || match.playerTwoUserId === viewerId;
  const mine = matches.filter(isMine);
  const current = mine.find(
    (match) => match.status === "scheduled" || match.status === "in_progress"
  );
  const submissions = current
    ? await db
        .select({
          playerOneScore: eventScoreSubmission.playerOneScore,
          playerTwoScore: eventScoreSubmission.playerTwoScore,
          status: eventScoreSubmission.status,
          submittedByUserId: eventScoreSubmission.submittedByUserId,
          winnerUserId: eventScoreSubmission.winnerUserId,
        })
        .from(eventScoreSubmission)
        .where(
          and(
            eq(eventScoreSubmission.matchId, current.id),
            inArray(eventScoreSubmission.status, ["pending", "disputed"])
          )
        )
        .orderBy(desc(eventScoreSubmission.createdAt))
    : [];

  const phase = eventPhase(activeEvent, now);
  const state = tournamentState({
    bracketType: activeEvent.bracketType,
    eventStatus: activeEvent.status,
    matches: mine,
    phase,
    registrationStatus,
    submissions,
    viewerId,
  });

  const standings =
    activeEvent.bracketType === "round_robin"
      ? roundRobinStandings(matches)
      : [];
  const names = await namesFor(
    db,
    matches.flatMap((match) => [match.playerOneUserId, match.playerTwoUserId])
  );
  const sideOf = (match: MatchRow) =>
    match.playerOneUserId === viewerId ? ("one" as const) : ("two" as const);
  const opponentOf = (match: MatchRow) =>
    sideName(match, sideOf(match) === "one" ? "two" : "one", names);

  const pending =
    submissions.find((row) => row.status === "pending") ?? submissions[0];
  const last = mine.findLast((match) => match.status === "completed");
  const viewerRank = standings.findIndex((row) => row.userId === viewerId);

  return {
    bracketType: activeEvent.bracketType,
    checkInOpensAt: new Date(
      activeEvent.startsAt.getTime() -
        (activeEvent.checkInMinutes ?? 30) * 60_000
    ).toISOString(),
    courts: courtBoard(matches).map((match) => ({
      courtLabel: match.courtLabel ?? "",
      matchId: match.id,
      mine: isMine(match),
      round: match.round,
      sideOne: sideName(match, "one", names) ?? "TBD",
      sideTwo: sideName(match, "two", names) ?? "TBD",
      status: match.status,
    })),
    endsAt: activeEvent.endsAt?.toISOString() ?? null,
    eventType: activeEvent.eventType,
    id: activeEvent.id,
    lastResult: last
      ? {
          opponentLabel: opponentOf(last),
          round: last.round,
          score: scoreFor(last),
          viewerSide: sideOf(last),
          won: last.winnerUserId === viewerId,
        }
      : null,
    name: activeEvent.name,
    nextMatch: current
      ? {
          courtLabel: current.courtLabel,
          id: current.id,
          opponentLabel: opponentOf(current),
          opponentUserId:
            sideOf(current) === "one"
              ? current.playerTwoUserId
              : current.playerOneUserId,
          pendingScore: pending
            ? {
                byViewer: pending.submittedByUserId === viewerId,
                playerOneScore: pending.playerOneScore,
                playerTwoScore: pending.playerTwoScore,
                status: pending.status,
                winnerUserId: pending.winnerUserId,
              }
            : null,
          playerOneUserId: current.playerOneUserId,
          playerTwoUserId: current.playerTwoUserId,
          round: current.round,
          scheduledAt: current.scheduledAt?.toISOString() ?? null,
          status: current.status,
          viewerSide: sideOf(current),
        }
      : null,
    phase,
    schedule: mine.map((match) => ({
      courtLabel: match.courtLabel,
      id: match.id,
      opponentLabel: opponentOf(match),
      round: match.round,
      scheduledAt: match.scheduledAt?.toISOString() ?? null,
      score: scoreFor(match),
      status: match.status,
      viewerSide: sideOf(match),
      won:
        match.status === "completed" && match.winnerUserId
          ? match.winnerUserId === viewerId
          : null,
    })),
    standings: standings.slice(0, 5).map((row, index) => ({
      losses: row.losses,
      name: names.get(row.userId) ?? "Player",
      rank: index + 1,
      userId: row.userId,
      wins: row.wins,
    })),
    startsAt: activeEvent.startsAt.toISOString(),
    status: activeEvent.status,
    viewer: {
      checkedIn: registrationStatus === "checked_in",
      rank: viewerRank === -1 ? null : viewerRank + 1,
      record: matchRecord(mine, viewerId),
      registered:
        registrationStatus === "registered" ||
        registrationStatus === "checked_in",
      state,
      waitlisted: registrationStatus === "waitlisted",
    },
  };
};

const isLooking = (entry: PresenceEntry, now: Date) =>
  Boolean(entry.lookingUntil && Date.parse(entry.lookingUntil) > now.getTime());

/** Closes every visit the player still has open. Returns those venues. */
const closeVisits = async (db: Db, userId: string, now: Date) => {
  const open = await db
    .select({
      enteredAt: venueVisit.enteredAt,
      id: venueVisit.id,
      venueId: venueVisit.venueId,
    })
    .from(venueVisit)
    .where(and(eq(venueVisit.userId, userId), isNull(venueVisit.exitedAt)))
    .limit(10);
  await Promise.all(
    open.map((visit) =>
      db
        .update(venueVisit)
        .set({
          durationMinutes: Math.max(
            0,
            Math.round((now.getTime() - visit.enteredAt.getTime()) / 60_000)
          ),
          exitedAt: now,
        })
        .where(eq(venueVisit.id, visit.id))
    )
  );
  return [...new Set(open.map((visit) => visit.venueId))];
};

/**
 * Starts a visit at this park, unless one is already open here. A player is
 * at one park at a time, so any other open visit closes. Returns the venues
 * the player left.
 */
const recordVisit = async (
  db: Db,
  userId: string,
  venueId: string,
  now: Date
) => {
  const [latest] = await db
    .select({ exitedAt: venueVisit.exitedAt, venueId: venueVisit.venueId })
    .from(venueVisit)
    .where(eq(venueVisit.userId, userId))
    .orderBy(desc(venueVisit.enteredAt), asc(venueVisit.exitedAt))
    .limit(1);
  if (latest && latest.venueId === venueId && !latest.exitedAt) {
    return [];
  }
  const left = await closeVisits(db, userId, now);
  await db.insert(venueVisit).values({
    enteredAt: now,
    id: crypto.randomUUID(),
    userId,
    venueId,
  });
  return left.filter((id) => id !== venueId);
};

/** Takes the player off the live count at parks they left. */
const leaveVenues = async (
  env: AppEnv["Bindings"],
  userId: string,
  venueIds: string[]
) => {
  await Promise.all(
    venueIds.map(async (venueId) => {
      try {
        await presenceStub(env, venueId)?.userExited(userId);
      } catch (error) {
        console.warn("Active mode presence exit failed:", error);
      }
    })
  );
};

/** The park the player's open visit is at, if any. */
const openVisitVenue = async (db: Db, userId: string) => {
  const [row] = await db
    .select(venueColumns)
    .from(venueVisit)
    .innerJoin(venue, eq(venue.id, venueVisit.venueId))
    .where(and(eq(venueVisit.userId, userId), isNull(venueVisit.exitedAt)))
    .orderBy(desc(venueVisit.enteredAt))
    .limit(1);
  return row ?? null;
};

/**
 * The geofence, driven by where the app says the player is. Inside a park:
 * they are here (a visit for the heat map, and on the live count). Outside
 * every park, or hidden for today: their visit closes and they drop off.
 */
const syncArrival = async (
  db: Db,
  env: AppEnv["Bindings"],
  userId: string,
  hereId: string | null,
  openVenueId: string | null,
  now: Date
) => {
  if (hereId) {
    try {
      await presenceStub(env, hereId)?.heartbeat(userId);
    } catch (error) {
      console.warn("Active mode presence heartbeat failed:", error);
    }
    if (openVenueId !== hereId) {
      await leaveVenues(
        env,
        userId,
        await recordVisit(db, userId, hereId, now)
      );
    }
    return;
  }
  if (openVenueId) {
    await leaveVenues(env, userId, await closeVisits(db, userId, now));
  }
};

/** Players here: friends and "looking" players by name, the rest counted. */
const loadPresence = async (
  db: Db,
  env: AppEnv["Bindings"],
  venueId: string,
  viewerId: string,
  now: Date
) => {
  let presence: PresenceEntry[] = [];
  const stub = presenceStub(env, venueId);
  if (stub) {
    try {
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
            presence.slice(0, PRESENCE_SCAN_LIMIT).map((entry) => entry.userId)
          ),
          gte(venueVisit.enteredAt, new Date(now.getTime() - PRESENCE_TTL_MS))
        )
      )
      // Times are stored to the second, so on a tie the open visit
      // (null exitedAt sorts first) is the latest.
      .orderBy(desc(venueVisit.enteredAt), asc(venueVisit.exitedAt))
      .limit(PRESENCE_SCAN_LIMIT * 4);
    const latest = latestVenueByUser(visits);
    presence = presence.filter((entry) => {
      const visit = latest.get(entry.userId);
      return !visit || (visit.venueId === venueId && !visit.exitedAt);
    });
  }

  const viewerEntry = presence.find((entry) => entry.userId === viewerId);
  const others = presence
    .filter((entry) => entry.userId !== viewerId)
    .toSorted((a, b) => b.enteredAt.localeCompare(a.enteredAt));
  const otherIds = others
    .slice(0, PRESENCE_SCAN_LIMIT)
    .map((entry) => entry.userId);
  const friendRows = otherIds.length
    ? await db
        .select({ id: friendship.requesterUserId })
        .from(friendship)
        .where(
          and(
            eq(friendship.userId, viewerId),
            inArray(friendship.requesterUserId, otherIds)
          )
        )
    : [];
  const friendIds = new Set(friendRows.map((row) => row.id));

  const visible = others
    .filter((entry) => friendIds.has(entry.userId) || isLooking(entry, now))
    .slice(0, PLAYERS_HERE_LIMIT);
  const people = visible.length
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
            visible.map((entry) => entry.userId)
          )
        )
    : [];
  const byId = new Map(people.map((person) => [person.id, person]));
  const playersHere = visible.flatMap((entry) => {
    const person = byId.get(entry.userId);
    if (!person) {
      return [];
    }
    return [
      {
        ...person,
        enteredAt: entry.enteredAt,
        friend: friendIds.has(entry.userId),
        lookingFor: isLooking(entry, now)
          ? (entry.matchMode ?? "doubles")
          : null,
      },
    ];
  });

  return {
    others,
    playersHere,
    playersHereCount: others.length,
    viewerHere: Boolean(viewerEntry),
    viewerLookingUntil:
      viewerEntry && isLooking(viewerEntry, now)
        ? (viewerEntry.lookingUntil ?? null)
        : null,
  };
};

/** Upcoming events and public leagues at this park, and how busy it gets. */
const loadPlace = async (
  db: Db,
  venueId: string,
  viewerId: string,
  activeEventId: string | null,
  now: Date,
  timeZone: string | undefined
) => {
  const [upcoming, leagues, visits] = await Promise.all([
    db
      .select({
        entryFeeCents: event.entryFeeCents,
        eventType: event.eventType,
        id: event.id,
        name: event.name,
        startsAt: event.startsAt,
      })
      .from(event)
      .where(
        and(
          eq(event.venueId, venueId),
          eq(event.status, "published"),
          gt(event.startsAt, now),
          lte(event.startsAt, new Date(now.getTime() + UPCOMING_DAYS * DAY_MS)),
          activeEventId ? ne(event.id, activeEventId) : undefined
        )
      )
      .orderBy(asc(event.startsAt))
      .limit(5),
    db
      .select({
        dayOfWeek: league.dayOfWeek,
        entryFeeCents: league.entryFeeCents,
        id: league.id,
        matchupType: league.matchupType,
        name: league.name,
        startTime: league.startTime,
        status: league.status,
      })
      .from(league)
      .where(
        and(
          eq(league.venueId, venueId),
          eq(league.visibility, "public"),
          inArray(league.status, [
            "recruiting",
            "drafting",
            "active",
            "playoffs",
          ])
        )
      )
      .orderBy(asc(league.name))
      .limit(5),
    db
      .select({ enteredAt: venueVisit.enteredAt })
      .from(venueVisit)
      .where(
        and(
          eq(venueVisit.venueId, venueId),
          gte(
            venueVisit.enteredAt,
            new Date(now.getTime() - BUSY_HISTORY_DAYS * DAY_MS)
          )
        )
      )
      .orderBy(desc(venueVisit.enteredAt))
      .limit(4000),
  ]);

  const joined = leagues.length
    ? await db
        .select({ leagueId: leagueRosterMember.leagueId })
        .from(leagueRosterMember)
        .where(
          and(
            eq(leagueRosterMember.userId, viewerId),
            eq(leagueRosterMember.active, true),
            inArray(
              leagueRosterMember.leagueId,
              leagues.map((row) => row.id)
            )
          )
        )
    : [];
  const joinedIds = new Set(joined.map((row) => row.leagueId));

  return {
    busyByHour: busyByHour(visits, now, timeZone),
    leagues: leagues.map((row) => ({ ...row, joined: joinedIds.has(row.id) })),
    upcoming: upcoming.map((row) => ({
      ...row,
      startsAt: row.startsAt.toISOString(),
    })),
  };
};

/** Active casters whose service area covers the park, nearest first. */
const castersNear = async (
  db: Db,
  point: { latitude: number; longitude: number }
) => {
  const box = boundingBox(point, MAX_CASTER_REACH_MILES * METERS_PER_MILE);
  const rows = await db
    .select({
      baseLatitude: casterProfile.baseLatitude,
      baseLongitude: casterProfile.baseLongitude,
      serviceRadiusMiles: casterProfile.serviceRadiusMiles,
      userId: casterProfile.userId,
    })
    .from(casterProfile)
    .where(
      and(
        eq(casterProfile.status, "active"),
        between(casterProfile.baseLatitude, box.minLat, box.maxLat),
        between(casterProfile.baseLongitude, box.minLng, box.maxLng)
      )
    )
    .limit(200);
  return rows
    .flatMap((row) => {
      if (row.baseLatitude === null || row.baseLongitude === null) {
        return [];
      }
      const miles =
        distanceMeters(point, {
          latitude: row.baseLatitude,
          longitude: row.baseLongitude,
        }) / METERS_PER_MILE;
      return miles <= row.serviceRadiusMiles ? [{ ...row, miles }] : [];
    })
    .toSorted((a, b) => a.miles - b.miles);
};

/** The viewer's open caster request at this park, and a price guide. */
const loadCaster = async (
  db: Db,
  place: { id: string; latitude: number; longitude: number },
  viewerId: string,
  now: Date
) => {
  const [[job], nearby] = await Promise.all([
    db
      .select({
        casterName: casterProfile.displayName,
        code: castingJob.code,
        courtLabel: castingJob.courtLabel,
        id: castingJob.id,
        meetupCode: castingJob.meetupCode,
        mode: castingJob.mode,
        paymentStatus: castingJob.paymentStatus,
        priceCents: castingJob.priceCents,
        requestedHours: castingJob.requestedHours,
        startsAt: castingJob.startsAt,
        status: castingJob.status,
        tipCents: castingJob.tipCents,
      })
      .from(castingJob)
      .leftJoin(
        casterProfile,
        eq(casterProfile.userId, castingJob.casterUserId)
      )
      .where(
        and(
          eq(castingJob.requesterUserId, viewerId),
          eq(castingJob.venueId, place.id),
          notInArray(castingJob.status, [...CLOSED_JOB_STATUSES]),
          gte(castingJob.startsAt, new Date(now.getTime() - 12 * HOUR_MS))
        )
      )
      .orderBy(desc(castingJob.startsAt))
      .limit(1),
    castersNear(db, place),
  ]);
  return {
    caster: job ? { ...job, startsAt: job.startsAt.toISOString() } : null,
    casterQuote: {
      hourlyRateCents: CASTER_HOURLY_CENTS,
      nearbyCount: nearby.length,
    },
    nearby,
  };
};

const notifyAll = async (
  db: Db,
  env: AppEnv["Bindings"],
  inputs: Parameters<typeof createNotification>[1][],
  label: string
) => {
  await Promise.all(
    inputs.map((input) =>
      createNotification(db, input, env).catch((error: unknown) =>
        console.warn(`${label} notification failed:`, error)
      )
    )
  );
};

/**
 * The park the player is at: inside a geofence now, or still within the
 * exit buffer of the park their open visit is at (so GPS drift at the edge
 * doesn't flip them out and back in).
 */
const resolveVenue = async (
  db: Db,
  viewerId: string,
  point: { latitude: number; longitude: number }
) => {
  const open = await openVisitVenue(db, viewerId);
  const found = await findVenueAt(db, {
    lat: point.latitude,
    lng: point.longitude,
  });
  if (!found && open && stillInside(point, open)) {
    return {
      here: {
        ...open,
        distanceMeters: Math.round(distanceMeters(point, open)),
      },
      open,
    };
  }
  return { here: found, open };
};

/**
 * Arriving is checking in: a registered player inside the geofence once
 * check-in opens is checked in, with no button to tap. Hidden players are
 * left alone.
 */
const checkInOnArrival = async (
  db: Db,
  activeEvent: Pick<
    ActiveEventRow,
    "checkInMinutes" | "id" | "startsAt" | "status"
  >,
  status: string | null,
  viewerId: string,
  hidden: boolean,
  now: Date
) => {
  if (
    hidden ||
    status !== "registered" ||
    activeEvent.status !== "published" ||
    eventPhase(activeEvent, now) === "upcoming"
  ) {
    return status;
  }
  await db
    .update(eventRegistration)
    .set({ checkedInAt: now, status: "checked_in", updatedAt: now })
    .where(
      and(
        eq(eventRegistration.eventId, activeEvent.id),
        eq(eventRegistration.userId, viewerId),
        eq(eventRegistration.status, "registered")
      )
    );
  return "checked_in";
};

/**
 * Active Mode: what the app shows when a player is standing inside a
 * venue's geofence. One read returns the venue, the tournament or league
 * night happening there with the player's place in it, who is here
 * (friends and players looking for a game by name, everyone else as a
 * count), and what else is on at this park.
 */
export const activeModeRouter = new Hono<AppEnv>()
  .get("/", requireAuth, zValidator("query", querySchema), async (c) => {
    const db = createDb(c.env.DB);
    const viewerId = c.var.authSession.user.id;
    const { ghost, lat, lng, tz } = c.req.valid("query");
    const now = new Date();
    const point = { latitude: lat, longitude: lng };

    const { here, open } = await resolveVenue(db, viewerId, point);
    const hidden = ghost === "1";
    await syncArrival(
      db,
      c.env,
      viewerId,
      hidden ? null : (here?.id ?? null),
      open?.id ?? null,
      now
    );
    if (!here) {
      return c.json(
        { serverTime: now.toISOString(), venue: null },
        HttpStatusCodes.OK
      );
    }

    // Events at this venue that are running now or start within 12 hours.
    const eventRows = await db
      .select({
        bracketType: event.bracketType,
        checkInMinutes: event.checkInMinutes,
        endsAt: event.endsAt,
        eventType: event.eventType,
        id: event.id,
        name: event.name,
        startsAt: event.startsAt,
        status: event.status,
      })
      .from(event)
      .where(
        and(
          eq(event.venueId, here.id),
          inArray(event.status, ["published", "completed"]),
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
    const registeredIds = new Set(
      registrations
        .filter((row) => row.status !== "cancelled")
        .map((row) => row.eventId)
    );
    const activeEvent = pickActiveEvent(eventRows, registeredIds, now);
    const registration = activeEvent
      ? registrations.find((row) => row.eventId === activeEvent.id)
      : undefined;
    const registrationStatus = activeEvent
      ? await checkInOnArrival(
          db,
          activeEvent,
          registration?.status ?? null,
          viewerId,
          hidden,
          now
        )
      : null;

    // The viewer's league night at this venue (staffed or park league).
    const sessionQuery = db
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

    const [eventPayload, [session], presence, place, caster] =
      await Promise.all([
        activeEvent
          ? loadEventContext(db, activeEvent, registrationStatus, viewerId, now)
          : Promise.resolve(null),
        sessionQuery,
        loadPresence(db, c.env, here.id, viewerId, now),
        loadPlace(db, here.id, viewerId, activeEvent?.id ?? null, now, tz),
        loadCaster(db, here, viewerId, now),
      ]);

    return c.json(
      {
        caster: caster.caster,
        casterQuote: caster.casterQuote,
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
        place,
        playersHere: presence.playersHere,
        playersHereCount: presence.playersHereCount,
        serverTime: now.toISOString(),
        venue: {
          city: here.city,
          courtCount: here.courtCount,
          distanceMeters: here.distanceMeters,
          id: here.id,
          name: here.name,
          venueType: here.venueType,
        },
        viewerHere: presence.viewerHere,
        viewerLookingUntil: presence.viewerLookingUntil,
      },
      HttpStatusCodes.OK
    );
  })
  /**
   * Self check-in for a registered player standing at the event's park,
   * from when check-in opens until the event ends.
   */
  .post(
    "/events/:id/check-in",
    requireAuth,
    zValidator("json", z.object(pointSchema)),
    async (c) => {
      const db = createDb(c.env.DB);
      const viewerId = c.var.authSession.user.id;
      const eventId = c.req.param("id");
      const point = c.req.valid("json");
      const now = new Date();
      const [record] = await db
        .select({
          checkInMinutes: event.checkInMinutes,
          endsAt: event.endsAt,
          startsAt: event.startsAt,
          status: event.status,
          venueId: event.venueId,
        })
        .from(event)
        .where(eq(event.id, eventId))
        .limit(1);
      if (!record || record.status !== "published") {
        return c.json(
          { message: "Event not found" },
          HttpStatusCodes.NOT_FOUND
        );
      }
      if (!(record.venueId && (await standingAt(db, record.venueId, point)))) {
        return c.json(
          { message: "Check in when you get to the courts." },
          HttpStatusCodes.FORBIDDEN
        );
      }
      if (eventPhase(record, now) === "upcoming") {
        return c.json(
          { message: "Check-in isn't open yet." },
          HttpStatusCodes.CONFLICT
        );
      }
      const [registration] = await db
        .select({ id: eventRegistration.id, status: eventRegistration.status })
        .from(eventRegistration)
        .where(
          and(
            eq(eventRegistration.eventId, eventId),
            eq(eventRegistration.userId, viewerId)
          )
        )
        .limit(1);
      if (!registration) {
        return c.json(
          { message: "You're not registered for this event." },
          HttpStatusCodes.NOT_FOUND
        );
      }
      if (registration.status === "checked_in") {
        return c.json({ status: "checked_in" }, HttpStatusCodes.OK);
      }
      if (registration.status !== "registered") {
        return c.json(
          { message: "Your spot isn't confirmed yet." },
          HttpStatusCodes.CONFLICT
        );
      }
      await db
        .update(eventRegistration)
        .set({ checkedInAt: now, status: "checked_in", updatedAt: now })
        .where(eq(eventRegistration.id, registration.id));
      return c.json({ status: "checked_in" }, HttpStatusCodes.OK);
    }
  )
  /**
   * "Looking for a game": the player shows by name to everyone at the park
   * for 45 minutes, and players here get one ping when it turns on.
   */
  .post(
    "/looking",
    requireAuth,
    zValidator("json", lookingSchema),
    async (c) => {
      const db = createDb(c.env.DB);
      const viewer = c.var.authSession.user;
      const input = c.req.valid("json");
      const now = new Date();
      const place = await standingAt(db, input.venueId, input);
      if (!place) {
        return c.json(
          { message: "You need to be at the park to do that." },
          HttpStatusCodes.FORBIDDEN
        );
      }
      const stub = presenceStub(c.env, place.id);
      if (!stub) {
        return c.json(
          { message: "Players here isn't available right now." },
          HttpStatusCodes.SERVICE_UNAVAILABLE
        );
      }
      const until = input.on
        ? new Date(now.getTime() + LOOKING_MS).toISOString()
        : null;
      if (input.on) {
        await leaveVenues(
          c.env,
          viewer.id,
          await recordVisit(db, viewer.id, place.id, now)
        );
      }
      const { started } = await stub.setLooking(
        viewer.id,
        until,
        input.matchMode
      );
      if (started) {
        const presence = await loadPresence(
          db,
          c.env,
          place.id,
          viewer.id,
          now
        );
        const slot = Math.floor(now.getTime() / LOOKING_MS);
        await notifyAll(
          db,
          c.env,
          presence.others.slice(0, LOOKING_PING_LIMIT).map((entry) => ({
            actorUserId: viewer.id,
            body: `${viewer.name} is looking for a ${input.matchMode} game. Open RallyCasts to team up or send a challenge.`,
            entityId: place.id,
            entityType: "challenge" as const,
            href: `/venues/${place.id}`,
            id: `looking:${place.id}:${viewer.id}:${slot}:${entry.userId}`,
            title: `Game wanted at ${place.name}`,
            type: "challenge" as const,
            userId: entry.userId,
          })),
          "Looking-for-game"
        );
      }
      return c.json({ lookingUntil: until }, HttpStatusCodes.OK);
    }
  )
  /**
   * Request a caster in a few taps: by the hour, or a 4-hour tournament
   * block at events. Nearby casters get an offer; the organizer is told.
   */
  .post(
    "/caster-requests",
    requireAuth,
    zValidator("json", casterRequestSchema),
    // oxlint-disable-next-line complexity -- Checks park, event and match, then prices and dispatches the request.
    async (c) => {
      const db = createDb(c.env.DB);
      const viewer = c.var.authSession.user;
      const input = c.req.valid("json");
      const now = new Date();
      const place = await standingAt(db, input.venueId, input);
      if (!place) {
        return c.json(
          { message: "You need to be at the park to request a caster." },
          HttpStatusCodes.FORBIDDEN
        );
      }

      const existing = await loadCaster(db, place, viewer.id, now);
      if (existing.caster) {
        return c.json(
          { job: existing.caster, nearbyCount: existing.nearby.length },
          HttpStatusCodes.OK
        );
      }

      const [eventRow] = input.eventId
        ? await db
            .select({
              endsAt: event.endsAt,
              id: event.id,
              name: event.name,
              organizerUserId: event.organizerUserId,
              startsAt: event.startsAt,
              venueId: event.venueId,
            })
            .from(event)
            .where(eq(event.id, input.eventId))
            .limit(1)
        : [];
      if (input.eventId && eventRow?.venueId !== place.id) {
        return c.json(
          { message: "Event not found" },
          HttpStatusCodes.NOT_FOUND
        );
      }
      const [match] =
        input.matchId && eventRow
          ? await db
              .select()
              .from(eventMatch)
              .where(
                and(
                  eq(eventMatch.id, input.matchId),
                  eq(eventMatch.eventId, eventRow.id)
                )
              )
              .limit(1)
          : [];
      if (input.matchId && !match) {
        return c.json(
          { message: "Match not found" },
          HttpStatusCodes.NOT_FOUND
        );
      }

      const { hours, priceCents } = casterPrice(input.package, input.hours);
      const startsAt =
        match?.scheduledAt && match.scheduledAt > now ? match.scheduledAt : now;
      const names = match
        ? await namesFor(db, [match.playerOneUserId, match.playerTwoUserId])
        : new Map<string, string>();
      const details = [
        eventRow?.name,
        match ? `Round ${match.round}` : null,
        match?.courtLabel,
        match
          ? `${sideName(match, "one", names) ?? "TBD"} vs ${sideName(match, "two", names) ?? "TBD"}`
          : null,
        input.package === "tournament" ? "Tournament block" : null,
      ].filter(Boolean);
      const draft = {
        code: makeOrderCode(),
        courtLabel: input.courtLabel ?? match?.courtLabel ?? null,
        endsAt: new Date(startsAt.getTime() + hours * HOUR_MS),
        id: createId(),
        meetupCode: makeMeetupCode(),
        mode: input.mode,
        notes: details.length
          ? details.join(" · ")
          : `Pickup games at ${place.name}`,
        priceCents: priceCents + input.tipCents,
        requestedHours: hours,
        requesterUserId: viewer.id,
        startsAt,
        status: "requested" as const,
        tipCents: input.tipCents,
        venueId: place.id,
      };
      const job = await insertWithOrderCode(draft, (row) =>
        db.insert(castingJob).values(row)
      );

      const offered = existing.nearby.slice(0, CASTER_OFFER_LIMIT);
      if (offered.length > 0) {
        await db.insert(castingJobOffer).values(
          offered.map((row) => ({
            casterUserId: row.userId,
            distanceMiles: Math.round(row.miles * 10) / 10,
            expiresAt: new Date(now.getTime() + 2 * HOUR_MS),
            id: createId(),
            jobId: job.id,
          }))
        );
      }
      const hoursLabel = `${hours} hr${hours === 1 ? "" : "s"}`;
      await notifyAll(
        db,
        c.env,
        [
          // Priced requests reach casters once paid (Stripe webhook).
          ...(job.priceCents > 0 ? [] : offered).map((row) => ({
            body: `${place.name} · ${job.notes} · ${hoursLabel}. Tap to accept.`,
            href: "/u/casts",
            title: "Caster needed nearby",
            userId: row.userId,
          })),
          ...(eventRow && eventRow.organizerUserId !== viewer.id
            ? [
                {
                  body: `${viewer.name} requested a caster: ${job.notes}.`,
                  href: `/events/${eventRow.id}`,
                  title: "Caster requested",
                  userId: eventRow.organizerUserId,
                },
              ]
            : []),
        ].map((recipient) => ({
          ...recipient,
          actorUserId: viewer.id,
          entityId: job.id,
          entityType: "casting_job" as const,
          id: `caster-request:${job.id}:${recipient.userId}`,
          type: "casting_job" as const,
        })),
        "Caster request"
      );

      return c.json(
        {
          job: {
            casterName: null,
            code: job.code,
            courtLabel: job.courtLabel,
            id: job.id,
            meetupCode: job.meetupCode,
            mode: job.mode,
            paymentStatus: "unpaid" as const,
            priceCents: job.priceCents,
            requestedHours: hours,
            startsAt: startsAt.toISOString(),
            status: job.status,
            tipCents: job.tipCents,
          },
          nearbyCount: existing.nearby.length,
        },
        HttpStatusCodes.CREATED
      );
    }
  );
