import { describe, expect, it } from "vitest";

import {
  checkoutReturnUrl,
  checkScore,
  computeByes,
  formatDueCountdown,
  formatGames,
  formatLadderStep,
  isValidTimeZone,
  parkMapUrl,
  parseCourtLabels,
  parseGameInputs,
  parseMatchWindow,
  parseQualifiers,
  pickGameDaySession,
  previewSeeds,
  viewerSkippedWeek,
} from "@/lib/game-day";
import { zonedInputToEpoch } from "@/lib/league-ops";

const rules = { bestOf: 3, pointTarget: 11, winBy: 2 };

const side = (...ids: string[]) => ({
  players: ids.map((userId) => ({ userId })),
});

describe("checkScore", () => {
  it("accepts a finished best-of-three", () => {
    const check = checkScore(
      [
        { a: 11, b: 7 },
        { a: 9, b: 11 },
        { a: 12, b: 10 },
      ],
      rules
    );
    expect(check.error).toBeNull();
    expect(check.winner).toBe("a");
    expect(check.gamesWonA).toBe(2);
  });

  it("explains unfinished, tied and impossible games", () => {
    expect(checkScore([{ a: 10, b: 8 }], rules).error).toBe(
      "Game 1 isn't finished yet."
    );
    expect(checkScore([{ a: 5, b: 5 }], rules).error).toBe(
      "Game 1 can't end in a tie."
    );
    expect(checkScore([{ a: 15, b: 3 }], rules).error).toBe(
      "Game 1 can't end that way."
    );
  });

  it("needs enough games and rejects extra ones", () => {
    expect(checkScore([], rules).error).toBe("Enter at least one game.");
    expect(checkScore([{ a: 11, b: 2 }], rules).error).toContain(
      "needs 2 games"
    );
    expect(
      checkScore(
        [
          { a: 11, b: 2 },
          { a: 11, b: 3 },
          { a: 11, b: 4 },
        ],
        rules
      ).error
    ).toContain("already won before game 3");
  });

  it("parses inputs and skips empty rows", () => {
    expect(
      parseGameInputs([
        { a: "11", b: "4" },
        { a: "", b: "" },
      ])
    ).toEqual([{ a: 11, b: 4 }]);
    expect(formatGames([{ a: 11, b: 4 }])).toBe("11-4");
    const gap = parseGameInputs([
      { a: "11", b: "4" },
      { a: "", b: "" },
      { a: "11", b: "6" },
    ]);
    expect(gap).toHaveLength(3);
    expect(checkScore(gap, rules).error).toBe(
      "Game 2 needs a score for both sides."
    );
  });
});

describe("pickGameDaySession", () => {
  const sessions = [
    { id: "done", scheduledAt: "2026-01-01T00:00:00Z", status: "completed" },
    { id: "next", scheduledAt: "2026-02-01T00:00:00Z", status: "scheduled" },
    { id: "live", scheduledAt: "2026-01-15T00:00:00Z", status: "active" },
  ];

  it("prefers the URL, then the active session", () => {
    expect(pickGameDaySession(sessions, "done")?.id).toBe("done");
    expect(pickGameDaySession(sessions)?.id).toBe("live");
  });

  it("falls back to upcoming, then last completed", () => {
    expect(pickGameDaySession(sessions.slice(0, 2))?.id).toBe("next");
    expect(pickGameDaySession(sessions.slice(0, 1))?.id).toBe("done");
    expect(pickGameDaySession([])).toBeNull();
  });

  it("picks the soonest future session over a closer past one", () => {
    const now = Date.parse("2026-03-10T00:00:00Z");
    const list = [
      { id: "past", scheduledAt: "2026-03-08T00:00:00Z", status: "scheduled" },
      { id: "later", scheduledAt: "2026-03-20T00:00:00Z", status: "scheduled" },
      { id: "soon", scheduledAt: "2026-03-13T00:00:00Z", status: "scheduled" },
    ];
    expect(pickGameDaySession(list, undefined, now)?.id).toBe("soon");
    expect(pickGameDaySession(list.slice(0, 1), undefined, now)?.id).toBe(
      "past"
    );
  });
});

describe("byes and ladder", () => {
  it("lists checked-in players not in a live matchup", () => {
    const present = ["a", "b", "c", "d"].map((userId) => ({
      displayName: userId,
      userId,
    }));
    const byes = computeByes(present, [
      { sideA: side("a"), sideB: side("b"), status: "scheduled" },
      { sideA: side("c"), sideB: side("d"), status: "void" },
    ]);
    expect(byes.map((player) => player.userId)).toEqual(["c", "d"]);
  });

  it("formats ladder steps", () => {
    expect(formatLadderStep(null, null)).toBe("Unplaced");
    expect(formatLadderStep(1, null)).toBe("Step 1 · Top");
    expect(formatLadderStep(2, 4)).toBe("Step 4 → Step 2 (+2)");
    expect(formatLadderStep(5, 3)).toBe("Step 3 → Step 5 (−2)");
  });
});

describe("playoffs", () => {
  const rows = [
    { divisionId: "d1", eligible: true, rank: 2 },
    { divisionId: "d1", eligible: false, rank: 1 },
    { divisionId: "d1", eligible: true, rank: 3 },
    { divisionId: "d2", eligible: true, rank: 1 },
  ];

  it("seeds eligible players in the division by rank", () => {
    const preview = previewSeeds(rows, {
      divisionId: "d1",
      includeIneligible: false,
      qualifiers: 2,
    });
    expect(preview.seeds.map((row) => row.rank)).toEqual([2, 3]);
    expect(preview.ineligibleCount).toBe(1);
    expect(
      previewSeeds(rows, {
        divisionId: "d1",
        includeIneligible: true,
        qualifiers: 2,
      }).seeds.map((row) => row.rank)
    ).toEqual([1, 2]);
  });

  it("parses qualifier counts and court labels", () => {
    expect(parseQualifiers("8")).toBe(8);
    expect(parseQualifiers("1")).toBeNull();
    expect(parseQualifiers("abc")).toBeNull();
    expect(parseCourtLabels("Court 1, Court 2\nCourt 1")).toEqual([
      "Court 1",
      "Court 2",
    ]);
  });
});

describe("park leagues", () => {
  const now = Date.parse("2026-03-01T00:00:00Z");

  it("counts down to the due date", () => {
    expect(formatDueCountdown(null, now)).toBeNull();
    expect(formatDueCountdown("2026-02-28T00:00:00Z", now)).toBe("Overdue");
    expect(formatDueCountdown("2026-03-04T04:00:00Z", now)).toBe(
      "Due in 3d 4h"
    );
    expect(formatDueCountdown("2026-03-01T00:45:00Z", now)).toBe("Due in 45m");
  });

  it("knows when the viewer skipped a week", () => {
    const voided = [{ sideA: side("me"), sideB: side("x"), status: "void" }];
    expect(viewerSkippedWeek(voided, "me")).toBe(true);
    expect(viewerSkippedWeek(voided, "other")).toBe(false);
    expect(
      viewerSkippedWeek(
        [{ sideA: side("me"), sideB: side("x"), status: "scheduled" }],
        "me"
      )
    ).toBe(false);
  });

  it("builds map links and parses inputs", () => {
    expect(parkMapUrl("Zilker Park")).toContain("query=Zilker%20Park");
    expect(zonedInputToEpoch("", "America/Chicago")).toBeNull();
    expect(zonedInputToEpoch("2027-01-12T18:30", "America/New_York")).toBe(
      Date.parse("2027-01-12T23:30:00.000Z")
    );
    expect(parseMatchWindow("7")).toBe(7);
    expect(parseMatchWindow("2")).toBeNull();
    expect(parseMatchWindow("15")).toBeNull();
    expect(isValidTimeZone("America/Chicago")).toBe(true);
    expect(isValidTimeZone("Mars/Base")).toBe(false);
    expect(isValidTimeZone(" ")).toBe(false);
  });
});

describe("checkoutReturnUrl", () => {
  it("keeps the invite code and drops the old checkout flag", () => {
    expect(
      checkoutReturnUrl(
        "https://app.example/leagues/lg-1?code=JOIN42&checkout=cancel#top"
      )
    ).toBe("https://app.example/leagues/lg-1?code=JOIN42");
  });
});
