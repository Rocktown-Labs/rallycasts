import { describe, expect, it } from "vitest";

import {
  busyByHour,
  casterPrice,
  distanceMeters,
  eventPhase,
  freshPresence,
  geofenceRadiusMeters,
  latestVenueByUser,
  matchRecord,
  pickActiveEvent,
  pickVenueInside,
  tournamentState,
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
      // Seen by the app 10 minutes ago: still here, though they came early.
      {
        enteredAt: "2026-12-27T08:00:00Z",
        lastSeenAt: "2026-12-27T14:50:00Z",
        userId: "d",
      },
      // The app went quiet an hour ago: they left.
      {
        enteredAt: "2026-12-27T13:30:00Z",
        lastSeenAt: "2026-12-27T14:00:00Z",
        userId: "e",
      },
    ];
    expect(freshPresence(entries, now).map((entry) => entry.userId)).toEqual([
      "a",
      "d",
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

describe("tournament state", () => {
  const me = "me";
  const match = (
    status: string,
    extra: Partial<{
      playerTwoUserId: string | null;
      round: number;
      winnerUserId: string | null;
    }> = {}
  ) => ({
    playerOneUserId: me,
    playerTwoUserId: "them",
    round: 1,
    status,
    winnerUserId: null,
    ...extra,
  });
  const state = (input: Partial<Parameters<typeof tournamentState>[0]>) =>
    tournamentState({
      bracketType: "single_elimination",
      eventStatus: "published",
      matches: [],
      phase: "live",
      registrationStatus: "registered",
      submissions: [],
      viewerId: me,
      ...input,
    });

  it("covers players who are not in the draw", () => {
    expect(state({ registrationStatus: null })).toBe("spectating");
    expect(state({ registrationStatus: "pending_payment" })).toBe("spectating");
    expect(state({ registrationStatus: "waitlisted" })).toBe("waitlisted");
    expect(state({ eventStatus: "completed", registrationStatus: null })).toBe(
      "finished"
    );
  });

  it("moves from registered to check-in to the match", () => {
    const matches = [match("scheduled")];
    expect(state({ matches, phase: "upcoming" })).toBe("registered");
    expect(state({ matches, phase: "check_in" })).toBe("check_in_open");
    expect(
      state({ matches, phase: "check_in", registrationStatus: "checked_in" })
    ).toBe("checked_in");
    expect(state({ matches, registrationStatus: "checked_in" })).toBe(
      "match_ready"
    );
    expect(
      state({
        matches: [match("in_progress")],
        registrationStatus: "checked_in",
      })
    ).toBe("playing");
    expect(
      state({
        matches: [match("scheduled", { playerTwoUserId: null })],
        registrationStatus: "checked_in",
      })
    ).toBe("between_matches");
  });

  it("follows the score from report to confirm to dispute", () => {
    const matches = [match("in_progress")];
    const base = { matches, registrationStatus: "checked_in" };
    expect(
      state({
        ...base,
        submissions: [{ status: "pending", submittedByUserId: me }],
      })
    ).toBe("score_sent");
    expect(
      state({
        ...base,
        submissions: [{ status: "pending", submittedByUserId: "them" }],
      })
    ).toBe("confirm_score");
    expect(
      state({
        ...base,
        submissions: [{ status: "disputed", submittedByUserId: "them" }],
      })
    ).toBe("score_disputed");
  });

  it("knows when a player is out or waiting on the next round", () => {
    const lost = [match("completed", { winnerUserId: "them" })];
    expect(state({ matches: lost })).toBe("eliminated");
    expect(state({ bracketType: "round_robin", matches: lost })).toBe(
      "between_matches"
    );
    expect(state({ matches: [match("completed", { winnerUserId: me })] })).toBe(
      "between_matches"
    );
    expect(state({ eventStatus: "completed", matches: lost })).toBe("finished");
    expect(
      matchRecord(
        [
          ...lost,
          match("completed", { round: 2, winnerUserId: me }),
          match("scheduled", { round: 3 }),
        ],
        me
      )
    ).toEqual({ losses: 1, wins: 1 });
  });
});

describe("park and caster helpers", () => {
  it("scales busy hours to the busiest hour on this weekday", () => {
    const now = new Date("2026-12-26T18:00:00Z");
    const visits = [
      new Date("2026-12-19T18:10:00Z"),
      new Date("2026-12-19T18:40:00Z"),
      new Date("2026-12-12T09:00:00Z"),
      new Date("2026-12-18T18:00:00Z"),
    ].map((enteredAt) => ({ enteredAt }));
    const hours = busyByHour(visits, now, "UTC");
    expect(hours).toHaveLength(24);
    expect(hours[18]).toBe(100);
    expect(hours[9]).toBe(50);
    expect(hours.reduce((sum, value) => sum + value, 0)).toBe(150);
    // Chicago is UTC-6, so the same visits land at 12 and 3 local time.
    const local = busyByHour(visits, now, "America/Chicago");
    expect(local[12]).toBe(100);
    expect(busyByHour(visits, now, "Not/AZone")).toHaveLength(24);
  });

  it("prices casters at the built-in rate", () => {
    expect(casterPrice("hourly", 1)).toEqual({ hours: 1, priceCents: 2500 });
    expect(casterPrice("hourly", 3)).toEqual({ hours: 3, priceCents: 7500 });
    expect(casterPrice("hourly", 0)).toEqual({ hours: 1, priceCents: 2500 });
    expect(casterPrice("hourly", 40)).toEqual({ hours: 8, priceCents: 20_000 });
    // The tournament block is 4 hours for less than 4 x the hourly rate.
    expect(casterPrice("tournament")).toEqual({ hours: 4, priceCents: 8000 });
    expect(casterPrice("tournament", 8)).toEqual({
      hours: 8,
      priceCents: 16_000,
    });
    expect(casterPrice("tournament", 99)).toEqual({
      hours: 12,
      priceCents: 24_000,
    });
  });
});
