import { describe, expect, it } from "vitest";

import {
  activeBarText,
  clockOffsetMs,
  countdownParts,
  formatCountdown,
  hereFor,
  initials,
  isHiddenToday,
  isInsideVenue,
  livePhase,
  localDayKey,
  registrationLabel,
  roundCoordinate,
  sheetKicker,
  venueLine,
  startsLine,
} from "./active-mode";
import type { ActiveModeData, ActiveModeEvent } from "./active-mode";

const NOW = Date.parse("2026-12-27T13:00:00Z");

const base: ActiveModeData = {
  event: null,
  league: null,
  playersHere: [],
  playersHereCount: 0,
  serverTime: "2026-12-27T13:00:00Z",
  venue: {
    city: "Austin",
    courtCount: 8,
    distanceMeters: 40,
    id: "v1",
    name: "Zilker Park",
    venueType: "park",
  },
  viewerHere: false,
};

const tournament = (
  startsAt: string,
  nextMatch: ActiveModeEvent["nextMatch"] = null
): ActiveModeEvent => ({
  checkInOpensAt: new Date(Date.parse(startsAt) - 30 * 60_000).toISOString(),
  endsAt: null,
  eventType: "tournament",
  id: "e1",
  name: "Winter Open",
  nextMatch,
  phase: "upcoming",
  startsAt,
  viewer: { checkedIn: false, registered: true },
});

describe("active mode", () => {
  it("formats countdowns", () => {
    expect(formatCountdown(4_324_000)).toBe("1:12:04");
    expect(formatCountdown(724_000)).toBe("12:04");
    expect(formatCountdown(-5)).toBe("0:00");
    expect(countdownParts(4_324_000)).toEqual({
      hours: "01",
      minutes: "12",
      seconds: "04",
    });
  });

  it("uses the server clock", () => {
    expect(clockOffsetMs("2026-12-27T13:00:10Z", NOW)).toBe(10_000);
    expect(clockOffsetMs("bad", NOW)).toBe(0);
  });

  it("only treats a venue response as inside", () => {
    expect(isInsideVenue({ serverTime: "x", venue: null })).toBe(false);
    expect(isInsideVenue(base)).toBe(true);
    expect(isInsideVenue()).toBe(false);
  });

  it("shows park, countdown and live bar text", () => {
    expect(activeBarText(base, NOW)).toEqual({
      dot: "park",
      subtitle: "No one else checked in",
      title: "Zilker Park",
    });
    expect(activeBarText({ ...base, playersHereCount: 1 }, NOW).subtitle).toBe(
      "1 player here"
    );
    expect(activeBarText({ ...base, playersHereCount: 6 }, NOW).subtitle).toBe(
      "6 players here"
    );

    const upcoming = { ...base, event: tournament("2026-12-27T14:12:04Z") };
    expect(activeBarText(upcoming, NOW)).toEqual({
      dot: "park",
      subtitle: "starts in 1:12:04",
      title: "Winter Open",
    });

    const live = {
      ...base,
      event: tournament("2026-12-27T12:00:00Z", {
        courtLabel: "Court 3",
        id: "m1",
        opponentLabel: "Rival",
        round: 2,
        scheduledAt: null,
        status: "scheduled",
      }),
    };
    expect(activeBarText(live, NOW)).toEqual({
      dot: "live",
      subtitle: "Up next: Court 3",
      title: "Winter Open",
    });
  });

  it("counts down to a league night", () => {
    const data = {
      ...base,
      league: {
        id: "l1",
        joinCode: null,
        name: "Zilker Weekly",
        scheduledAt: "2026-12-27T13:30:00Z",
        sessionId: "s1",
        sessionNumber: 3,
        status: "scheduled",
      },
    };
    expect(activeBarText(data, NOW).subtitle).toBe("Week 3 in 30:00");
    expect(
      activeBarText(data, Date.parse("2026-12-27T13:31:00Z")).subtitle
    ).toBe("Week 3 is on");
  });

  it("builds sheet labels", () => {
    expect(sheetKicker(base)).toBe("You're at");
    expect(venueLine(base)).not.toContain(base.venue.name);
    expect(
      venueLine({ ...base, event: tournament("2026-12-27T14:00:00Z") })
    ).toContain(base.venue.name);
    expect(
      sheetKicker({ ...base, event: tournament("2026-12-27T14:00:00Z") })
    ).toBe("Tournament");
    expect(startsLine("upcoming", "2:30 PM", "2:00 PM")).toBe(
      "Starts 2:30 PM · check-in opens 2:00 PM"
    );
    expect(startsLine("check_in", "2:30 PM", "2:00 PM")).toBe(
      "Starts 2:30 PM · check-in is open"
    );
    expect(registrationLabel({ checkedIn: false, registered: true })).toBe(
      "You're registered"
    );
    expect(
      registrationLabel({ checkedIn: false, registered: false })
    ).toBeNull();
  });

  it("flips phase from the start time", () => {
    const event = tournament("2026-12-27T13:20:00Z");
    expect(livePhase(event, NOW)).toBe("check_in");
    expect(livePhase(event, Date.parse("2026-12-27T12:40:00Z"))).toBe(
      "upcoming"
    );
    expect(livePhase(event, Date.parse("2026-12-27T13:20:00Z"))).toBe("live");
  });

  it("formats players and hide-for-today", () => {
    expect(hereFor("2026-12-27T12:35:00Z", NOW)).toBe("here 25 min");
    expect(hereFor("2026-12-27T11:30:00Z", NOW)).toBe("here 1 hr");
    expect(hereFor("2026-12-27T13:00:00Z", NOW)).toBe("just got here");
    expect(initials("Jordan Lee")).toBe("JL");
    expect(initials("  ")).toBe("?");
    const today = new Date(2026, 11, 27, 18, 0);
    expect(localDayKey(today)).toBe("2026-12-27");
    expect(isHiddenToday("2026-12-27", today)).toBe(true);
    expect(isHiddenToday("2026-12-26", today)).toBe(false);
    expect(isHiddenToday(null, today)).toBe(false);
    expect(roundCoordinate(30.2669123)).toBe(30.2669);
  });
});
