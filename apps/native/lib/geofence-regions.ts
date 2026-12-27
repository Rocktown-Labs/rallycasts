/**
 * Pure helpers for background park geofences. No Expo imports, so the
 * rules are easy to test.
 */

/** iOS watches at most 20 regions per app; keep a little headroom. */
export const MAX_WATCHED_PARKS = 18;

/** Look this far around the player for parks to watch (miles). */
export const WATCH_SEARCH_MILES = 25;

/** Re-pick the watched parks after the player moves this far (meters). */
export const REWATCH_AFTER_METERS = 5000;

/** Same radius as the server (and the Radar geofences). */
export const parkRadiusMeters = (courtCount: number | null | undefined) =>
  (courtCount ?? 0) > 4 ? 300 : 200;

export interface WatchablePark {
  courtCount?: number | null;
  id: string;
  latitude?: number | null;
  longitude?: number | null;
  name?: string | null;
}

export interface ParkRegion {
  identifier: string;
  latitude: number;
  longitude: number;
  notifyOnEnter: true;
  notifyOnExit: true;
  radius: number;
}

const EARTH_RADIUS_METERS = 6_371_000;
const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

export const metersBetween = (
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number }
) => {
  const dLat = toRadians(b.latitude - a.latitude);
  const dLng = toRadians(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a.latitude)) *
      Math.cos(toRadians(b.latitude)) *
      Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(h));
};

/** The closest parks with coordinates, as OS geofence regions. */
export const parkRegions = (
  parks: WatchablePark[],
  from: { latitude: number; longitude: number }
): ParkRegion[] =>
  parks
    .flatMap((park) =>
      typeof park.latitude === "number" && typeof park.longitude === "number"
        ? [
            {
              distance: metersBetween(from, {
                latitude: park.latitude,
                longitude: park.longitude,
              }),
              region: {
                identifier: park.id,
                latitude: park.latitude,
                longitude: park.longitude,
                notifyOnEnter: true as const,
                notifyOnExit: true as const,
                radius: parkRadiusMeters(park.courtCount),
              },
            },
          ]
        : []
    )
    .toSorted((a, b) => a.distance - b.distance)
    .slice(0, MAX_WATCHED_PARKS)
    .map((entry) => entry.region);

/** True when the watched parks were picked far enough away to re-pick. */
export const shouldRewatch = (
  lastCenter: { latitude: number; longitude: number } | null,
  now: { latitude: number; longitude: number }
) => !lastCenter || metersBetween(lastCenter, now) >= REWATCH_AFTER_METERS;

/** One arrival alert per park per day. */
export const arrivalAlertKey = (parkId: string, day: string) =>
  `active-mode:arrived:${parkId}:${day}`;
