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

/** How far ahead an upcoming event still counts as "the event here". */
export const EVENT_LOOKAHEAD_MS = 12 * HOUR_MS;
/** Events without an end time are treated as running this long. */
export const DEFAULT_EVENT_LENGTH_MS = 8 * HOUR_MS;
/** Presence entries older than this are stale (the DO never expires them). */
export const PRESENCE_TTL_MS = 4 * HOUR_MS;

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

export const freshPresence = <T extends { enteredAt: string }>(
  entries: T[],
  now: Date
) =>
  entries.filter((entry) => {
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
