import { describe, expect, it } from "vitest";

import {
  distanceMeters,
  eventPhase,
  freshPresence,
  geofenceRadiusMeters,
  latestVenueByUser,
  pickActiveEvent,
  pickVenueInside,
} from "./active-mode";

const HOUR = 3_600_000;
const park = { latitude: 30.2669, longitude: -97.7729 };

describe("active mode helpers", () => {
  it("uses the Radar geofence radius", () => {
    expect(geofenceRadiusMeters(null)).toBe(200);
    expect(geofenceRadiusMeters(4)).toBe(200);
    expect(geofenceRadiusMeters(12)).toBe(300);
  });

  it("finds the closest venue whose geofence holds the point", () => {
    const point = { latitude: 30.2672, longitude: -97.7729 };
    expect(Math.round(distanceMeters(park, point))).toBe(33);
    const venues = [
      { courtCount: 2, id: "far", latitude: 30.27, longitude: -97.7729 },
      { courtCount: 8, id: "zilker", ...park },
    ];
    expect(pickVenueInside(point, venues)).toMatchObject({
      distanceMeters: 33,
      id: "zilker",
    });
    // 250 m away is outside a 2-court park but inside an 8-court one.
    const edge = { latitude: 30.26915, longitude: -97.7729 };
    expect(pickVenueInside(edge, [{ ...venues[1], courtCount: 2 }])).toBeNull();
    expect(pickVenueInside(edge, [venues[1]])?.id).toBe("zilker");
  });

  it("moves from upcoming to check-in to live", () => {
    const startsAt = new Date("2026-12-27T15:00:00Z");
    const at = (iso: string) =>
      eventPhase({ checkInMinutes: 30, startsAt }, new Date(iso));
    expect(at("2026-12-27T14:00:00Z")).toBe("upcoming");
    expect(at("2026-12-27T14:45:00Z")).toBe("check_in");
    expect(at("2026-12-27T15:00:00Z")).toBe("live");
  });

  it("prefers the viewer's event, then the live one, then the soonest", () => {
    const now = new Date("2026-12-27T15:00:00Z");
    const make = (
      id: string,
      offsetHours: number,
      endsAt: Date | null = null
    ) => ({
      endsAt,
      id,
      startsAt: new Date(now.getTime() + offsetHours * HOUR),
    });
    const events = [
      make("soon", 1),
      make("live", -1),
      make("mine", 3),
      make("ended", -5, new Date(now.getTime() - HOUR)),
      make("tomorrow", 20),
    ];
    expect(pickActiveEvent(events, new Set(), now)?.id).toBe("live");
    expect(pickActiveEvent(events, new Set(["mine"]), now)?.id).toBe("mine");
    expect(pickActiveEvent([events[3], events[4]], new Set(), now)).toBeNull();
  });

  it("drops stale presence entries", () => {
    const now = new Date("2026-12-27T15:00:00Z");
    const entries = [
      { enteredAt: "2026-12-27T14:00:00Z", userId: "a" },
      { enteredAt: "2026-12-27T09:00:00Z", userId: "b" },
      { enteredAt: "nope", userId: "c" },
    ];
    expect(freshPresence(entries, now).map((entry) => entry.userId)).toEqual([
      "a",
    ]);
  });

  it("keeps each player's most recent visit", () => {
    const visits = [
      { exitedAt: null, userId: "a", venueId: "riverside" },
      { exitedAt: null, userId: "b", venueId: "park" },
      { exitedAt: null, userId: "a", venueId: "park" },
    ];
    const latest = latestVenueByUser(visits);
    expect(latest.get("a")?.venueId).toBe("riverside");
    expect(latest.get("b")?.venueId).toBe("park");
    expect(latest.size).toBe(2);
  });
});
