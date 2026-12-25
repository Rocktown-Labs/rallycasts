// @vitest-environment node
import { describe, expect, it } from "vitest";

import { LeagueApiError } from "@/lib/hooks/use-leagues";
import {
  formatSessionWhen,
  groupSessionsByMonth,
  isInvalidRating,
  leagueOpsErrorMessage,
  parseRating,
  parseSkipDates,
  pickDeskSession,
  sessionActions,
  zonedDateKey,
  zonedDateTimeToIso,
  zonedTimeKey,
} from "@/lib/league-ops";

import { buildAddRosterBody } from "../roster/add-player-form";
import { buildDivisionBody } from "../roster/divisions-panel";
import {
  buildGenerateBody,
  nextWeekdayKey,
} from "../schedule/generate-schedule-form";
import { buildSessionBody } from "../schedule/session-form";

const apiError = (code: string, status = 409) =>
  new LeagueApiError("raw", status, code);

describe("league time zone helpers", () => {
  it("converts a league-local wall time to UTC, both sides of DST", () => {
    expect(zonedDateTimeToIso("2027-01-12", "18:30", "America/New_York")).toBe(
      "2027-01-12T23:30:00.000Z"
    );
    expect(zonedDateTimeToIso("2027-07-13", "18:30", "America/New_York")).toBe(
      "2027-07-13T22:30:00.000Z"
    );
    expect(zonedDateTimeToIso("2027-01-12", "09:00", "Asia/Tokyo")).toBe(
      "2027-01-12T00:00:00.000Z"
    );
  });

  it("falls back to UTC for a missing or unknown zone", () => {
    expect(zonedDateTimeToIso("2027-01-12", "18:30", null)).toBe(
      "2027-01-12T18:30:00.000Z"
    );
    expect(zonedDateTimeToIso("2027-01-12", "18:30", "Mars/Olympus")).toBe(
      "2027-01-12T18:30:00.000Z"
    );
  });

  it("rejects malformed dates and times", () => {
    expect(zonedDateTimeToIso("", "18:30", "UTC")).toBeNull();
    expect(zonedDateTimeToIso("2027-01-12", "25:00", "UTC")).toBeNull();
  });

  it("round-trips through the league zone", () => {
    const iso = "2027-01-13T00:30:00.000Z";
    expect(zonedDateKey(iso, "America/Chicago")).toBe("2027-01-12");
    expect(zonedTimeKey(iso, "America/Chicago")).toBe("18:30");
    expect(formatSessionWhen(iso, "America/Chicago")).toBe(
      "Tue, Jan 12 · 6:30 PM"
    );
  });

  it("groups sessions by league-local month", () => {
    const groups = groupSessionsByMonth(
      [
        { id: "a", scheduledAt: "2027-01-27T00:30:00.000Z" },
        // Feb 1 00:30 UTC is still Jan 31 in Chicago.
        { id: "b", scheduledAt: "2027-02-01T00:30:00.000Z" },
        { id: "c", scheduledAt: "2027-02-08T00:30:00.000Z" },
      ],
      "America/Chicago"
    );
    expect(groups.map((group) => group.label)).toEqual([
      "January 2027",
      "February 2027",
    ]);
    expect(groups[0]?.sessions.map((session) => session.id)).toEqual([
      "a",
      "b",
    ]);
  });

  it("finds the next league-local weekday", () => {
    // Wed Jan 13 2027 03:00 UTC is still Tue Jan 12 in Chicago.
    const now = new Date("2027-01-13T03:00:00.000Z");
    expect(nextWeekdayKey(now, 2, "America/Chicago")).toBe("2027-01-12");
    expect(nextWeekdayKey(now, 4, "America/Chicago")).toBe("2027-01-14");
  });
});

const NOW = new Date("2026-12-25T12:00:00.000Z");

describe("schedule payloads", () => {
  it("sends count, weekday, time and skip dates for generate", () => {
    expect(
      buildGenerateBody(
        {
          count: "8",
          dayOfWeek: "2",
          firstDate: "2027-01-12",
          skipDates: "2027-02-16, 2027-03-02 2027-02-16",
          startTime: "18:30",
        },
        "America/Chicago",
        NOW
      )
    ).toEqual({
      count: 8,
      dayOfWeek: 2,
      skipDates: ["2027-02-16", "2027-03-02"],
      startAt: "2027-01-12T18:00:00.000Z",
      startTime: "18:30",
    });
  });

  it("rejects bad generate input", () => {
    const base = {
      count: "8",
      dayOfWeek: "2",
      firstDate: "2027-01-12",
      skipDates: "",
      startTime: "18:30",
    };
    expect(buildGenerateBody({ ...base, count: "0" }, null, NOW)).toMatch(
      /between 1 and 90/u
    );
    expect(
      buildGenerateBody({ ...base, skipDates: "Feb 16" }, null, NOW)
    ).toMatch(/Skip dates/u);
    expect(
      buildGenerateBody({ ...base, skipDates: "2027-02-30" }, null, NOW)
    ).toMatch(/check 2027-02-30/u);
    expect(
      buildGenerateBody({ ...base, firstDate: "2026-12-01" }, null, NOW)
    ).toMatch(/from today on/u);
  });

  it("builds a single-session create body in the league zone", () => {
    expect(
      buildSessionBody(
        { date: "2027-01-19", time: "19:00", title: "  Make-up night " },
        "America/Chicago"
      )
    ).toEqual({
      scheduledAt: "2027-01-20T01:00:00.000Z",
      title: "Make-up night",
    });
    expect(
      buildSessionBody({ date: "2027-01-19", time: "19:00", title: "" }, null)
    ).toEqual({ scheduledAt: "2027-01-19T19:00:00.000Z", title: null });
  });

  it("parses skip dates and flags bad ones", () => {
    expect(parseSkipDates("2027-02-16,,2027-03-02")).toEqual({
      dates: ["2027-02-16", "2027-03-02"],
      invalid: [],
    });
    expect(parseSkipDates("tomorrow").invalid).toEqual(["tomorrow"]);
    expect(parseSkipDates("2027-02-30 2027-02-28")).toEqual({
      dates: ["2027-02-28"],
      invalid: ["2027-02-30"],
    });
  });

  it("rejects dates that don't exist instead of rolling over", () => {
    expect(zonedDateTimeToIso("2027-02-31", "18:30", "UTC")).toBeNull();
    expect(zonedDateTimeToIso("2028-02-29", "18:30", "UTC")).toBe(
      "2028-02-29T18:30:00.000Z"
    );
  });

  it("offers row actions by session status", () => {
    expect(sessionActions("scheduled")).toMatchObject({
      canDelete: true,
      canOpenCheckIn: true,
      canStart: true,
    });
    expect(sessionActions("check_in")).toMatchObject({
      canCancel: true,
      canDelete: false,
      canOpenCheckIn: false,
      canStart: true,
    });
    expect(sessionActions("active")).toMatchObject({
      canCancel: false,
      canEdit: false,
      canEnd: true,
      canStart: false,
    });
    expect(Object.values(sessionActions("completed")).some(Boolean)).toBe(
      false
    );
  });

  it("opens the live session on the desk first", () => {
    expect(
      pickDeskSession([
        { id: "done", scheduledAt: "", status: "completed" },
        { id: "next", scheduledAt: "", status: "scheduled" },
        { id: "open", scheduledAt: "", status: "check_in" },
      ])?.id
    ).toBe("open");
    expect(pickDeskSession([])).toBeNull();
  });
});

describe("roster payloads and errors", () => {
  const form = {
    divisionId: "",
    partner: "",
    rating: "",
    username: "@Jane",
  };

  it("adds one player by username", () => {
    expect(buildAddRosterBody("player", form)).toEqual({
      divisionId: null,
      rating: null,
      username: "Jane",
    });
    expect(buildAddRosterBody("player", { ...form, rating: "3.5" })).toEqual({
      divisionId: null,
      rating: 3.5,
      username: "Jane",
    });
  });

  it("adds a pair with a partner username", () => {
    expect(
      buildAddRosterBody("pair", { ...form, divisionId: "d-1", partner: "sam" })
    ).toEqual({
      divisionId: "d-1",
      partnerUsername: "sam",
      rating: null,
      username: "Jane",
    });
    expect(buildAddRosterBody("pair", { ...form, partner: "jane" })).toMatch(
      /partner with themselves/u
    );
  });

  it("validates ratings and division skill ranges", () => {
    expect(isInvalidRating(parseRating("9"))).toBe(true);
    expect(parseRating("")).toBeNull();
    expect(buildAddRosterBody("player", { ...form, rating: "x" })).toMatch(
      /0 to 8/u
    );
    expect(
      buildDivisionBody({
        name: "Upper",
        skillMax: "3",
        skillMin: "4",
        sortOrder: 0,
      })
    ).toMatch(/can't be above/u);
    expect(
      buildDivisionBody({
        name: " Upper ",
        skillMax: "",
        skillMin: "4",
        sortOrder: 2,
      })
    ).toEqual({ name: "Upper", skillMax: null, skillMin: 4, sortOrder: 2 });
  });

  it("maps API error codes to plain copy", () => {
    expect(leagueOpsErrorMessage(apiError("USER_NOT_FOUND", 404))).toMatch(
      /couldn't find a RallyCasts account/u
    );
    expect(leagueOpsErrorMessage(apiError("CAPACITY_REACHED"))).toMatch(
      /league is full/u
    );
    expect(leagueOpsErrorMessage(apiError("TEAM_FULL"))).toMatch(
      /two starters/u
    );
    expect(leagueOpsErrorMessage(apiError("ALREADY_ON_ROSTER"))).toMatch(
      /already on the roster/u
    );
    expect(leagueOpsErrorMessage(apiError("FORBIDDEN", 403))).toMatch(
      /owners and admins/u
    );
    expect(leagueOpsErrorMessage(apiError("SOMETHING_NEW"))).toBe("raw");
    expect(leagueOpsErrorMessage(new Error("boom"))).toMatch(/Try again/u);
  });
});
