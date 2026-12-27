import { describe, expect, it } from "vitest";

import {
  activeBarText,
  busyLevel,
  busyNowLabel,
  buildScoreSubmission,
  casterAvailability,
  casterTileSub,
  casterNeedsPayment,
  casterOptions,
  casterStatusLabel,
  confirmSubmission,
  feeLabel,
  hiddenPlayersNote,
  leagueWhen,
  matchupLabel,
  peakHourLabel,
  playersHereSummary,
  playerTag,
  tournamentCard,
  viewerScore,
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
  EMPTY_PLAYERS_HINT,
  emptyPlaceNote,
  emptyPlayersHint,
  heatCaption,
  recordLine,
} from "./active-mode";
import type {
  ActiveModeData,
  ActiveModeEvent,
  ActiveModeNextMatch,
  TournamentState,
} from "./active-mode";

const NOW = Date.parse("2026-12-27T13:00:00Z");

const base: ActiveModeData = {
  caster: null,
  casterQuote: { hourlyRateCents: null, nearbyCount: 0 },
  event: null,
  league: null,
  place: {
    busyByHour: Array.from({ length: 24 }, () => 0),
    leagues: [],
    upcoming: [],
  },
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
  viewerLookingUntil: null,
};

const tournament = (
  startsAt: string,
  nextMatch: ActiveModeEvent["nextMatch"] = null
): ActiveModeEvent => ({
  bracketType: "single_elimination",
  checkInOpensAt: new Date(Date.parse(startsAt) - 30 * 60_000).toISOString(),
  courts: [],
  endsAt: null,
  eventType: "tournament",
  id: "e1",
  lastResult: null,
  name: "Winter Open",
  nextMatch,
  phase: "upcoming",
  schedule: [],
  standings: [],
  startsAt,
  status: "published",
  viewer: {
    checkedIn: false,
    rank: null,
    record: { losses: 0, wins: 0 },
    registered: true,
    state: "registered",
    waitlisted: false,
  },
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
      subtitle: "No one else here yet",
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
      event: tournament("2026-12-27T12:00:00Z", nextMatch()),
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
    expect(registrationLabel(viewerOf("registered"))).toBe("You're registered");
    expect(
      registrationLabel({ ...viewerOf("spectating"), registered: false })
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

const viewerOf = (state: TournamentState): ActiveModeEvent["viewer"] => ({
  checkedIn: false,
  rank: null,
  record: { losses: 0, wins: 0 },
  registered: true,
  state,
  waitlisted: false,
});

const nextMatch = (
  overrides: Partial<ActiveModeNextMatch> = {}
): ActiveModeNextMatch => ({
  courtLabel: "Court 3",
  id: "m1",
  opponentLabel: "Rival",
  opponentUserId: "u2",
  pendingScore: null,
  playerOneUserId: "u1",
  playerTwoUserId: "u2",
  round: 2,
  scheduledAt: null,
  status: "scheduled",
  viewerSide: "one",
  ...overrides,
});

const inState = (
  state: TournamentState,
  match: ActiveModeNextMatch | null = nextMatch()
): ActiveModeEvent => ({
  ...tournament("2026-12-27T12:00:00Z", match),
  viewer: viewerOf(state),
});

describe("tournament play", () => {
  it("shows the record once", () => {
    const live = inState("between_matches");
    live.viewer.record = { losses: 0, wins: 1 };
    live.viewer.rank = 2;
    expect(recordLine(live)).toBe("Record 1–0 · #2 in standings");
    const done = inState("finished");
    done.viewer.record = { losses: 1, wins: 0 };
    done.viewer.rank = null;
    expect(recordLine(done)).toBeNull();
  });
  it("nudges the bar when the player has something to do", () => {
    expect(
      activeBarText({ ...base, event: inState("check_in_open") }, NOW).subtitle
    ).toBe("Check-in is open");
    expect(
      activeBarText({ ...base, event: inState("match_ready") }, NOW).subtitle
    ).toBe("You're up on Court 3");
    expect(
      activeBarText({ ...base, event: inState("confirm_score") }, NOW).subtitle
    ).toBe("Confirm your score");
    expect(
      activeBarText({ ...base, event: inState("checked_in") }, NOW).subtitle
    ).toBe("Up next: Court 3");
  });

  it("gives each state one main card and action", () => {
    // Arriving checks the player in, so there is no check-in button.
    expect(tournamentCard(inState("check_in_open")).action).toBeNull();
    const ready = tournamentCard(inState("match_ready"));
    expect(ready.title).toBe("You're up on Court 3");
    expect(ready.detail).toBe("vs Rival · Round 2");
    expect(ready.action).toBe("report_score");
    const pending = nextMatch({
      pendingScore: {
        byViewer: false,
        playerOneScore: 6,
        playerTwoScore: 11,
        status: "pending",
        winnerUserId: "u2",
      },
    });
    const confirm = tournamentCard(inState("confirm_score", pending));
    expect(confirm.title).toBe("Rival reported 6–11");
    expect(confirm.actionLabel).toBe("Confirm 6–11");
    expect(tournamentCard(inState("score_sent", pending)).title).toBe(
      "You sent 6–11"
    );
    expect(tournamentCard(inState("score_disputed")).actionLabel).toBe(
      "Send score again"
    );
    expect(tournamentCard(inState("waitlisted", null)).title).toBe(
      "You're on the waitlist"
    );
    expect(tournamentCard(inState("spectating", null)).action).toBe("bracket");
    const lost = {
      ...inState("eliminated", null),
      lastResult: {
        opponentLabel: "Rival",
        round: 3,
        score: { playerOne: 9, playerTwo: 11 },
        viewerSide: "one" as const,
        won: false,
      },
    };
    expect(tournamentCard(lost).title).toBe("Out in round 3");
    expect(tournamentCard(lost).detail).toContain("Lost 9–11 to Rival");
  });

  it("turns my score and theirs into the server shape", () => {
    expect(buildScoreSubmission(nextMatch(), 11, 7)).toEqual({
      playerOneScore: 11,
      playerTwoScore: 7,
      winnerUserId: "u1",
    });
    expect(
      buildScoreSubmission(nextMatch({ viewerSide: "two" }), 11, 7)
    ).toEqual({
      playerOneScore: 7,
      playerTwoScore: 11,
      winnerUserId: "u2",
    });
    expect(buildScoreSubmission(nextMatch(), 9, 9)).toEqual({
      error: "A match needs a winner.",
    });
    expect(
      buildScoreSubmission(nextMatch({ playerTwoUserId: null }), 11, 3)
    ).toEqual({
      error: "Your opponent isn't set yet.",
    });
    expect(confirmSubmission(nextMatch())).toBeNull();
    expect(viewerScore({ playerOne: 4, playerTwo: 11 }, "two")).toBe("11–4");
  });
});

describe("park mode", () => {
  it("captions the live count without naming anyone", () => {
    expect(heatCaption(0)).toBe("Just you here right now");
    expect(heatCaption(1)).toBe("other player here now");
    expect(heatCaption(6)).toBe("other players here now");
  });

  it("words empty states for where the player is", () => {
    expect(emptyPlayersHint(true)).toMatch(/^You're the only one/u);
    expect(emptyPlayersHint(false)).toBe(EMPTY_PLAYERS_HINT);
    expect(emptyPlaceNote(true)).toBe("No other leagues or events here yet.");
    expect(emptyPlaceNote(false)).toBe("No leagues or events here yet.");
  });
  it("summarises players without naming strangers", () => {
    const friend = {
      enteredAt: "2026-12-27T12:30:00Z",
      friend: true,
      id: "f1",
      image: null,
      lookingFor: null,
      name: "Sam",
      username: null,
    };
    expect(playersHereSummary(4, [friend])).toBe("4 players here · 1 friend");
    expect(hiddenPlayersNote(4, 1)).toContain("3 other players are here");
    expect(hiddenPlayersNote(1, 1)).toBeNull();
    expect(playerTag({ ...friend, lookingFor: "doubles" })).toBe(
      "Looking for doubles"
    );
    expect(playerTag(friend)).toBe("Friend");
  });

  it("reads the busy hours", () => {
    const busy: number[] = Array.from({ length: 24 }, (_, hour) =>
      hour === 18 ? 100 : 0
    );
    busy[9] = 40;
    expect(busyNowLabel(busy, 18)).toBe("Usually busy around now");
    expect(busyNowLabel(busy, 9)).toBe("Usually steady around now");
    expect(
      busyNowLabel(
        Array.from({ length: 24 }, () => 0),
        9
      )
    ).toContain("Not enough");
    expect(peakHourLabel(busy)).toBe("Busiest around 6 PM");
    expect(busyLevel(0)).toBe(0);
    expect(busyLevel(100)).toBe(4);
    expect(leagueWhen(2, "18:30")).toBe("Tuesdays · 6:30 PM");
    expect(leagueWhen(null, null)).toBe("Schedule coming soon");
    expect(feeLabel(2500)).toBe("$25 entry");
    expect(matchupLabel("team")).toBe("Teams");
  });

  it("prices caster packages like the server", () => {
    const quote = { hourlyRateCents: 4000, nearbyCount: 2 };
    const event = { ...inState("match_ready"), endsAt: "2026-12-27T17:00:00Z" };
    const options = casterOptions(quote, event, NOW);
    expect(options.map((option) => [option.id, option.hours])).toEqual([
      ["match", 1],
      ["two_hours", 2],
      ["event", 4],
    ]);
    expect(options[0]?.priceLabel).toBe("about $40");
    expect(
      casterOptions({ hourlyRateCents: null, nearbyCount: 0 }, null, NOW)
    ).toEqual([
      {
        hours: 2,
        id: "two_hours",
        label: "2 hours",
        priceLabel: "price set by the caster",
      },
    ]);
    expect(casterAvailability(quote)).toBe("2 casters nearby · usually $40/hr");
    expect(casterTileSub(quote)).toBe("2 nearby · $40/hr");
    expect(casterTileSub({ ...quote, nearbyCount: 0 })).toBe("None nearby yet");
    const job = {
      casterName: "Ana",
      id: "j1",
      paymentStatus: "unpaid",
      priceCents: 8000,
      requestedHours: 2,
      startsAt: "2026-12-27T13:00:00Z",
      status: "accepted",
    };
    expect(casterStatusLabel(job)).toBe("Ana is on the way");
    expect(casterNeedsPayment(job)).toBe(true);
    expect(casterNeedsPayment({ ...job, paymentStatus: "paid" })).toBe(false);
  });
});
