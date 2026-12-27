import { describe, expect, it } from "vitest";

import { buildLeagueRosterCsv, csvCell } from "./csv";
import { buildLeagueCalendarIcs } from "./ics";

describe("league CSV exports", () => {
  it("quotes RFC 4180 cells and guards spreadsheet formulas", () => {
    expect(csvCell('A, "B"\nC')).toBe('"A, ""B""\nC"');
    expect(csvCell('  =HYPERLINK("x")')).toBe('"\'  =HYPERLINK(""x"")"');
    expect(csvCell("\tvalue")).toBe("'\tvalue");
    expect(csvCell(-3.5)).toBe("-3.5");
  });

  it("always returns the exact header and serializes nullable roster values", () => {
    const header =
      "display_name,username,team_name,division_name,active,squad_line,is_sub,payment_status,rating,created_at\r\n";
    expect(buildLeagueRosterCsv([])).toBe(header);
    expect(
      buildLeagueRosterCsv([
        {
          active: false,
          createdAt: new Date("2026-12-26T18:00:00.000Z"),
          displayName: "Ada, A.",
          divisionName: null,
          isSub: true,
          paymentStatus: "paid",
          rating: null,
          squadLine: "SUB",
          teamName: 'Kitchen "Kings"',
          username: null,
        },
      ])
    ).toBe(
      `${header}"Ada, A.",,"Kitchen ""Kings""",,false,SUB,true,paid,,2026-12-26T18:00:00.000Z\r\n`
    );
  });
});

describe("league calendar exports", () => {
  const base = {
    league: {
      id: "lge_test",
      locationLabel: "Courts; North, Gate\\A\nRoom",
      name: "Club, League",
      roundDurationMinutes: 12,
      roundsPerNight: 3,
      timeZone: "America/New_York",
    },
    now: new Date("2026-12-26T18:42:10.000Z"),
    origin: "https://rallycasts.com/",
  };

  it("escapes text, emits only active sessions, and uses UTC times", () => {
    const calendar = buildLeagueCalendarIcs({
      ...base,
      sessions: [
        {
          id: "ses_active",
          scheduledAt: new Date("2027-01-07T23:30:00.000Z"),
          sessionNumber: 4,
          status: "scheduled",
          title: null,
          weekNumber: 4,
        },
        {
          id: "ses_cancelled",
          scheduledAt: new Date("2027-01-14T23:30:00.000Z"),
          sessionNumber: 5,
          status: "cancelled",
          title: null,
          weekNumber: 5,
        },
      ],
    });
    expect(calendar).toContain("X-WR-CALNAME:Club\\, League");
    const unfolded = calendar.replaceAll("\r\n ", "");
    expect(unfolded).toContain(
      "DESCRIPTION:Week 4 · Session 4 (America/New_York). https://rallycasts.com/leagues/lge_test"
    );
    expect(calendar).toContain("LOCATION:Courts\\; North\\, Gate\\\\A\\nRoom");
    expect(calendar).toContain("DTSTART:20270107T233000Z");
    expect(calendar).toContain("DTEND:20270108T003000Z");
    expect(calendar.match(/BEGIN:VEVENT/gu)).toHaveLength(1);
    expect(calendar.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(calendar.replaceAll("\r\n", "")).not.toContain("\n");
  });

  it("folds UTF-8 content at 75 octets and adds invite codes only when supplied", () => {
    const calendar = buildLeagueCalendarIcs({
      ...base,
      inviteCode: "join + code",
      league: { ...base.league, name: "é".repeat(100) },
      sessions: [
        {
          id: "ses_long",
          scheduledAt: new Date("2027-01-07T23:30:00.000Z"),
          sessionNumber: 1,
          status: "scheduled",
          title: null,
          weekNumber: 1,
        },
      ],
    });
    const encoder = new TextEncoder();
    expect(
      calendar
        .split("\r\n")
        .every((line) => encoder.encode(line).byteLength <= 75)
    ).toBe(true);
    expect(calendar).toContain("?code=join%20%2B%20code");
  });
});
