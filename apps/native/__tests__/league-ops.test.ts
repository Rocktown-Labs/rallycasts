// @ts-expect-error -- bun:test types are provided at runtime by Bun
import { describe, expect, it } from "bun:test";

import { ApiError } from "../lib/api";
import {
  buildAddRosterBody,
  buildDivisionBody,
  buildGenerateBody,
  buildSessionBody,
  groupSessionsByMonth,
  isRealDateKey,
  leagueOpsErrorMessage,
  normalizeUsername,
  parseRating,
  pickDeskSession,
  sessionActions,
} from "../lib/league-ops";

const NOW = new Date("2027-01-10T15:00:00.000Z");

describe("roster body builders", () => {
  it("strips a leading @ and sends a single player", () => {
    expect(
      buildAddRosterBody("single", {
        divisionId: "",
        partner: "",
        rating: "3.5",
        username: " @jane ",
      })
    ).toEqual({ divisionId: null, rating: 3.5, username: "jane" });
  });

  it("adds the partner for a pair and rejects a self-pair", () => {
    expect(
      buildAddRosterBody("pair", {
        divisionId: "div-1",
        partner: "@sam",
        rating: "",
        username: "jane",
      })
    ).toEqual({
      divisionId: "div-1",
      partnerUsername: "sam",
      rating: null,
      username: "jane",
    });
    expect(
      buildAddRosterBody("pair", {
        divisionId: "",
        partner: "JANE",
        rating: "",
        username: "jane",
      })
    ).toBe("A player can't partner with themselves.");
  });

  it("rejects ratings outside 0 to 8", () => {
    expect(parseRating("")).toBeNull();
    expect(parseRating("8.5")).toBeNaN();
    expect(parseRating("abc")).toBeNaN();
    expect(normalizeUsername("@@x")).toBe("x");
  });
});

describe("division body builder", () => {
  it("requires a name and an ordered skill range", () => {
    expect(
      buildDivisionBody({ name: " ", skillMax: "", skillMin: "", sortOrder: 0 })
    ).toBe("Give the division a name.");
    expect(
      buildDivisionBody({ name: "Adv", skillMax: "2", skillMin: "4", sortOrder: 1 })
    ).toBe("The lowest skill level can't be above the highest.");
    expect(
      buildDivisionBody({ name: "Adv", skillMax: "8", skillMin: "4", sortOrder: 1 })
    ).toEqual({ name: "Adv", skillMax: 8, skillMin: 4, sortOrder: 1 });
  });
});

describe("generate and single session builders", () => {
  it("anchors a series at noon on the first date in league time", () => {
    const body = buildGenerateBody(
      {
        count: "4",
        dayOfWeek: 2,
        firstDate: "2027-01-12",
        skipDates: "2027-01-19",
        startTime: "18:30",
      },
      "America/Chicago",
      NOW
    );
    expect(body).toEqual({
      count: 4,
      dayOfWeek: 2,
      skipDates: ["2027-01-19"],
      startAt: "2027-01-12T18:00:00.000Z",
      startTime: "18:30",
    });
  });

  it("rejects counts outside 1 to 90 and past first dates", () => {
    const base = { dayOfWeek: 2, skipDates: "", startTime: "18:30" };
    expect(
      buildGenerateBody({ ...base, count: "0", firstDate: "2027-01-12" }, "UTC", NOW)
    ).toBe("Pick between 1 and 90 sessions.");
    expect(
      buildGenerateBody({ ...base, count: "3", firstDate: "2027-01-01" }, "UTC", NOW)
    ).toBe("Pick a first date from today on.");
  });

  it("builds one session body in the league zone and validates the date", () => {
    expect(
      buildSessionBody({ date: "2027-02-02", time: "19:00", title: "" }, "UTC")
    ).toMatchObject({ scheduledAt: "2027-02-02T19:00:00.000Z" });
    expect(isRealDateKey("2027-02-30")).toBe(false);
    expect(isRealDateKey("2027-02-28")).toBe(true);
  });
});

describe("session state helpers", () => {
  it("gives row actions that match the session state", () => {
    expect(sessionActions("scheduled")).toMatchObject({
      canDelete: true,
      canStart: true,
      canOpenCheckIn: true,
    });
    expect(sessionActions("active")).toMatchObject({ canEnd: true, canStart: false });
    expect(sessionActions("completed")).toMatchObject({
      canCancel: false,
      canEnd: false,
      canStart: false,
    });
  });

  it("opens the live session on the desk, else check-in, else next scheduled", () => {
    const sessions = [
      { id: "a", scheduledAt: "2027-01-01T00:00:00Z", status: "completed" },
      { id: "b", scheduledAt: "2027-01-08T00:00:00Z", status: "scheduled" },
      { id: "c", scheduledAt: "2027-01-15T00:00:00Z", status: "check_in" },
    ];
    expect(pickDeskSession(sessions)?.id).toBe("c");
    expect(pickDeskSession(sessions.slice(0, 2))?.id).toBe("b");
    expect(pickDeskSession(sessions.slice(0, 1))).toBeNull();
  });

  it("groups sessions by league month, keeping order", () => {
    const groups = groupSessionsByMonth(
      [
        { scheduledAt: "2027-01-05T18:00:00Z" },
        { scheduledAt: "2027-01-12T18:00:00Z" },
        { scheduledAt: "2027-02-02T18:00:00Z" },
      ],
      "UTC"
    );
    expect(groups.map((g) => g.sessions.length)).toEqual([2, 1]);
  });
});

describe("error copy", () => {
  it("falls back to server copy for unknown codes and never reveals raw codes", () => {
    const error = new ApiError("raw server text", 409, "SESSION_HAS_PENDING_MATCHUPS");
    expect(leagueOpsErrorMessage(error)).toContain("End anyway");
    expect(
      leagueOpsErrorMessage(new ApiError("raw server text", 403, "FORBIDDEN"))
    ).toBe("Only club owners and admins can manage this league.");
    expect(leagueOpsErrorMessage(new Error("x"), "fallback")).toBe("fallback");
  });
});
