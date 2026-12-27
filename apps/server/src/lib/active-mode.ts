/**
 * Pure helpers for Active Mode: which venue the player is standing in and
 * what state its event is in. Kept free of I/O so they are easy to test.
 */

const EARTH_RADIUS_METERS = 6_371_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** Matches the Radar geofence radius set in geofence-sync.ts. */
export const geofenceRadiusMeters = (courtCount: number | null | undefined) =>
  (courtCount ?? 0) > 4 ? 300 : 200;

/** Largest radius above, used for the bounding-box prefilter. */
export const MAX_GEOFENCE_RADIUS_METERS = 300;

/**
 * A player already at a park stays there until they are this far past its
 * edge, so GPS drift at the boundary doesn't flip them in and out.
 */
export const GEOFENCE_EXIT_BUFFER_METERS = 75;

const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

export const distanceMeters = (
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number }
) => {
  const deltaLat = toRadians(to.latitude - from.latitude);
  const deltaLng = toRadians(to.longitude - from.longitude);
  const haversine =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(toRadians(from.latitude)) *
      Math.cos(toRadians(to.latitude)) *
      Math.sin(deltaLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(haversine));
};

/** Degrees of latitude/longitude that cover `meters` around a point. */
export const boundingBox = (
  point: { latitude: number; longitude: number },
  meters: number
) => {
  const latDelta = meters / 111_320;
  const lngDelta =
    meters /
    (111_320 * Math.max(Math.cos((point.latitude * Math.PI) / 180), 0.01));
  return {
    maxLat: point.latitude + latDelta,
    maxLng: point.longitude + lngDelta,
    minLat: point.latitude - latDelta,
    minLng: point.longitude - lngDelta,
  };
};

export interface VenueCandidate {
  courtCount: number | null;
  id: string;
  latitude: number;
  longitude: number;
}

/** The closest venue whose geofence contains the point, or null. */
export const pickVenueInside = <T extends VenueCandidate>(
  point: { latitude: number; longitude: number },
  venues: T[]
): (T & { distanceMeters: number }) | null => {
  let best: (T & { distanceMeters: number }) | null = null;
  for (const venue of venues) {
    const distance = distanceMeters(point, venue);
    if (distance > geofenceRadiusMeters(venue.courtCount)) {
      continue;
    }
    if (!best || distance < best.distanceMeters) {
      best = { ...venue, distanceMeters: Math.round(distance) };
    }
  }
  return best;
};

/** True while a player already here is still close enough to stay. */
export const stillInside = (
  point: { latitude: number; longitude: number },
  venue: VenueCandidate
) =>
  distanceMeters(point, venue) <=
  geofenceRadiusMeters(venue.courtCount) + GEOFENCE_EXIT_BUFFER_METERS;

/** How far ahead an upcoming event still counts as "the event here". */
export const EVENT_LOOKAHEAD_MS = 12 * HOUR_MS;
/** Events without an end time are treated as running this long. */
export const DEFAULT_EVENT_LENGTH_MS = 8 * HOUR_MS;
/** Presence entries older than this are stale (the DO never expires them). */
export const PRESENCE_TTL_MS = 4 * HOUR_MS;
/**
 * The app reports where a player is every couple of minutes while it is
 * open. A player it hasn't heard from in this long has left the park.
 */
export const PRESENCE_SEEN_TTL_MS = 45 * MINUTE_MS;

export type ActiveEventPhase = "upcoming" | "check_in" | "live";

export const eventPhase = (
  event: { checkInMinutes: number | null; startsAt: Date },
  now: Date
): ActiveEventPhase => {
  const start = event.startsAt.getTime();
  if (now.getTime() >= start) {
    return "live";
  }
  const checkInOpens = start - (event.checkInMinutes ?? 30) * MINUTE_MS;
  return now.getTime() >= checkInOpens ? "check_in" : "upcoming";
};

export const eventIsCurrent = (
  event: { endsAt: Date | null; startsAt: Date },
  now: Date
) => {
  const start = event.startsAt.getTime();
  const end = event.endsAt?.getTime() ?? start + DEFAULT_EVENT_LENGTH_MS;
  const time = now.getTime();
  return time <= end && start - time <= EVENT_LOOKAHEAD_MS;
};

/**
 * Prefer the event the viewer is registered for, then the one that is
 * live, then the soonest.
 */
export const pickActiveEvent = <
  T extends { endsAt: Date | null; id: string; startsAt: Date },
>(
  events: T[],
  registeredEventIds: ReadonlySet<string>,
  now: Date
): T | null => {
  const current = events.filter((event) => eventIsCurrent(event, now));
  const rank = (event: T) => [
    registeredEventIds.has(event.id) ? 0 : 1,
    event.startsAt.getTime() <= now.getTime() ? 0 : 1,
    event.startsAt.getTime(),
  ];
  current.sort((left, right) => {
    const a = rank(left);
    const b = rank(right);
    for (let index = 0; index < a.length; index += 1) {
      const diff = (a[index] ?? 0) - (b[index] ?? 0);
      if (diff !== 0) {
        return diff;
      }
    }
    return 0;
  });
  return current[0] ?? null;
};

/**
 * Players still here. One the app has been reporting drops out soon after
 * it stops; a manual or Radar check-in lasts PRESENCE_TTL_MS.
 */
export const freshPresence = <
  T extends { enteredAt: string; lastSeenAt?: string },
>(
  entries: T[],
  now: Date
) =>
  entries.filter((entry) => {
    if (entry.lastSeenAt) {
      const seen = Date.parse(entry.lastSeenAt);
      return (
        Number.isFinite(seen) && now.getTime() - seen <= PRESENCE_SEEN_TTL_MS
      );
    }
    const entered = Date.parse(entry.enteredAt);
    return (
      Number.isFinite(entered) && now.getTime() - entered <= PRESENCE_TTL_MS
    );
  });

/** Most recent visit per player, from visits sorted newest first. */
export const latestVenueByUser = <
  T extends { exitedAt: Date | null; userId: string; venueId: string },
>(
  visitsNewestFirst: T[]
) => {
  const latest = new Map<string, T>();
  for (const visit of visitsNewestFirst) {
    if (!latest.has(visit.userId)) {
      latest.set(visit.userId, visit);
    }
  }
  return latest;
};

/**
 * Where a player stands in the tournament happening at this park. The app
 * picks its main card and its primary button from this one value.
 */
export type TournamentState =
  | "spectating"
  | "waitlisted"
  | "registered"
  | "check_in_open"
  | "checked_in"
  | "match_ready"
  | "playing"
  | "score_sent"
  | "confirm_score"
  | "score_disputed"
  | "between_matches"
  | "eliminated"
  | "finished";

export interface StateMatch {
  playerOneUserId: string | null;
  playerTwoUserId: string | null;
  round: number;
  status: string;
  winnerUserId: string | null;
}

export interface StateSubmission {
  status: string;
  submittedByUserId: string;
}

// oxlint-disable-next-line complexity -- One branch per tournament state.
export const tournamentState = (input: {
  bracketType: string;
  eventStatus: string;
  matches: StateMatch[];
  phase: ActiveEventPhase;
  /** Submissions on the current match only. */
  submissions: StateSubmission[];
  registrationStatus: string | null;
  viewerId: string;
}): TournamentState => {
  const { registrationStatus: status, viewerId } = input;
  if (!status || status === "cancelled" || status === "pending_payment") {
    return input.eventStatus === "completed" ? "finished" : "spectating";
  }
  if (status === "waitlisted") {
    return "waitlisted";
  }
  if (input.eventStatus === "completed") {
    return "finished";
  }
  const checkedIn = status === "checked_in";
  const ordered = input.matches.toSorted((a, b) => a.round - b.round);
  const current = ordered.find(
    (match) => match.status === "scheduled" || match.status === "in_progress"
  );
  if (current) {
    const mine = input.submissions.some(
      (row) => row.submittedByUserId === viewerId && row.status === "pending"
    );
    const theirs = input.submissions.some(
      (row) => row.submittedByUserId !== viewerId && row.status === "pending"
    );
    if (input.submissions.some((row) => row.status === "disputed")) {
      return "score_disputed";
    }
    if (mine) {
      return "score_sent";
    }
    if (theirs) {
      return "confirm_score";
    }
    if (current.status === "in_progress") {
      return "playing";
    }
    if (!checkedIn && input.phase !== "upcoming") {
      return "check_in_open";
    }
    if (current.playerOneUserId && current.playerTwoUserId) {
      if (input.phase === "live") {
        return "match_ready";
      }
      return checkedIn ? "checked_in" : "registered";
    }
    return "between_matches";
  }
  const played = ordered.filter((match) => match.status === "completed");
  const last = played.at(-1);
  if (last) {
    const lost = last.winnerUserId !== null && last.winnerUserId !== viewerId;
    if (lost && input.bracketType === "single_elimination") {
      return "eliminated";
    }
    return "between_matches";
  }
  if (input.phase === "upcoming") {
    return "registered";
  }
  return checkedIn ? "checked_in" : "check_in_open";
};

/** Wins and losses from the viewer's completed matches. */
export const matchRecord = (matches: StateMatch[], viewerId: string) => {
  let wins = 0;
  let losses = 0;
  for (const match of matches) {
    if (match.status !== "completed" || !match.winnerUserId) {
      continue;
    }
    if (match.winnerUserId === viewerId) {
      wins += 1;
    } else {
      losses += 1;
    }
  }
  return { losses, wins };
};

/** Hour of day (0-23) in a time zone, falling back to UTC. */
export const hourIn = (date: Date, timeZone: string | null | undefined) => {
  try {
    const hour = new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      hourCycle: "h23",
      timeZone: timeZone ?? "UTC",
    }).format(date);
    return Number(hour) % 24;
  } catch {
    return date.getUTCHours();
  }
};

const weekdayIn = (date: Date, timeZone: string | null | undefined) => {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: timeZone ?? "UTC",
      weekday: "short",
    }).format(date);
  } catch {
    return String(date.getUTCDay());
  }
};

/**
 * How busy the park usually is on this weekday, hour by hour: the share of
 * the busiest hour (0-100) from past check-ins. Anonymous by design, so it
 * can show strangers' activity without saying who they are.
 */
export const busyByHour = (
  visits: { enteredAt: Date }[],
  now: Date,
  timeZone: string | null | undefined
) => {
  const counts = Array.from({ length: 24 }, () => 0);
  const today = weekdayIn(now, timeZone);
  for (const visit of visits) {
    if (weekdayIn(visit.enteredAt, timeZone) !== today) {
      continue;
    }
    const hour = hourIn(visit.enteredAt, timeZone);
    counts[hour] = (counts[hour] ?? 0) + 1;
  }
  const peak = Math.max(...counts);
  return peak === 0
    ? counts
    : counts.map((count) => Math.round((count / peak) * 100));
};

/** Caster packages a player can book from Active Mode. */
export type CasterPackage = "match" | "two_hours" | "event";

const MIN_EVENT_CAST_HOURS = 2;
const MAX_EVENT_CAST_HOURS = 10;

export const casterPackageHours = (
  pkg: CasterPackage,
  event: { endsAt: Date | null; startsAt: Date } | null,
  now: Date
) => {
  if (pkg === "match") {
    return 1;
  }
  if (pkg === "two_hours" || !event) {
    return 2;
  }
  const start = Math.max(event.startsAt.getTime(), now.getTime());
  const end =
    event.endsAt?.getTime() ??
    event.startsAt.getTime() + DEFAULT_EVENT_LENGTH_MS;
  const hours = Math.ceil((end - start) / HOUR_MS);
  return Math.min(MAX_EVENT_CAST_HOURS, Math.max(MIN_EVENT_CAST_HOURS, hours));
};

/** Middle hourly rate of the casters who can reach this park. */
export const medianRateCents = (rates: number[]) => {
  const paid = rates.filter((rate) => rate > 0).toSorted((a, b) => a - b);
  if (paid.length === 0) {
    return null;
  }
  const middle = Math.floor(paid.length / 2);
  return paid.length % 2 === 1
    ? (paid[middle] ?? null)
    : Math.round(((paid[middle - 1] ?? 0) + (paid[middle] ?? 0)) / 2);
};

export const METERS_PER_MILE = 1609.344;
