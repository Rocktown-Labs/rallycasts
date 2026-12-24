import { describe, expect, it } from "vitest";

import {
  bracketPreviewText,
  demoSeedPlayerCount,
  feeBreakdown,
  hostableMemberships,
  nextCourtLabel,
  nextPowerOfTwo,
  normalizeCourtLabels,
  parseCapacity,
  parseEntryFeeCents,
  pickDefaultOrganizationId,
  resizeCourtLabels,
  roundRobinMath,
  singleEliminationMath,
  startDatePresets,
  wizardPresets,
} from "./event-wizard";

const membership = (id: string, role: string) => ({
  organization: { id, name: `Club ${id}` },
  role,
});

describe("capacity", () => {
  it("accepts any whole number from 2 up with no upper cap", () => {
    expect(parseCapacity("2")).toBe(2);
    expect(parseCapacity(" 24 ")).toBe(24);
    expect(parseCapacity("256")).toBe(256);
    expect(parseCapacity("1000")).toBe(1000);
    expect(parseCapacity("1")).toBeNull();
    expect(parseCapacity("")).toBeNull();
    expect(parseCapacity("12.5")).toBeNull();
    expect(parseCapacity("-8")).toBeNull();
  });

  it("rounds bracket sizes up to the next power of two", () => {
    expect(nextPowerOfTwo(2)).toBe(2);
    expect(nextPowerOfTwo(16)).toBe(16);
    expect(nextPowerOfTwo(24)).toBe(32);
    expect(nextPowerOfTwo(129)).toBe(256);
  });
});

describe("single elimination math", () => {
  it("gives 24 players a 32 bracket with 8 byes", () => {
    expect(singleEliminationMath(24)).toEqual({
      bracketSize: 32,
      byes: 8,
      format: "single_elimination",
      matches: 23,
      roundNames: ["R32", "R16", "QF", "SF", "Final"],
      rounds: 5,
    });
    expect(bracketPreviewText("single_elimination", 24)).toBe(
      "24-player Single Elimination · 5 rounds (R32 → R16 → QF → SF → Final) · 23 matches · 8 first-round byes"
    );
  });

  it("handles 256 players beyond the old 128 cap", () => {
    const math = singleEliminationMath(256);
    expect(math).toMatchObject({ bracketSize: 256, byes: 0, matches: 255 });
    expect(math.rounds).toBe(8);
    // Long round paths are dropped to keep the line readable.
    expect(bracketPreviewText("single_elimination", 256)).toBe(
      "256-player Single Elimination · 8 rounds · 255 matches · 0 first-round byes"
    );
  });
});

describe("round robin math", () => {
  it("uses n-1 rounds for even fields and n rounds for odd fields", () => {
    expect(roundRobinMath(8)).toMatchObject({
      advisory: false,
      matches: 28,
      rounds: 7,
    });
    expect(roundRobinMath(7)).toMatchObject({ matches: 21, rounds: 7 });
  });

  it("uses singular wording for tiny fields", () => {
    expect(bracketPreviewText("round_robin", 2)).toBe(
      "2-player Round Robin · 1 round · 1 match · 1 game each"
    );
    expect(bracketPreviewText("single_elimination", 3)).toContain(
      "1 first-round bye"
    );
  });

  it("flags fields above 16 players", () => {
    expect(roundRobinMath(16).advisory).toBe(false);
    expect(roundRobinMath(17).advisory).toBe(true);
  });
});

describe("entry fees", () => {
  it("parses dollar amounts into cents", () => {
    expect(parseEntryFeeCents("25")).toBe(2500);
    expect(parseEntryFeeCents("25.5")).toBe(2550);
    expect(parseEntryFeeCents("")).toBe(0);
    expect(parseEntryFeeCents("abc")).toBeNull();
    expect(parseEntryFeeCents("1.999")).toBeNull();
    expect(parseEntryFeeCents("10000")).toBe(1_000_000);
    expect(parseEntryFeeCents("10000.01")).toBeNull();
  });

  it("applies the 10% platform fee and projects the club net", () => {
    expect(feeBreakdown(2500, 16)).toEqual({
      feeCents: 250,
      grossCents: 40_000,
      netPerPlayerCents: 2250,
      projectedNetCents: 36_000,
      projectedPlatformFeeCents: 4000,
    });
    expect(feeBreakdown(2500, null).projectedNetCents).toBeNull();
  });
});

describe("courts", () => {
  it("trims, drops blanks, and de-duplicates names", () => {
    expect(
      normalizeCourtLabels([" Court 1 ", "", "court 1", "Center Court"])
    ).toEqual(["Court 1", "Center Court"]);
  });

  it("fills the first free Court N slot and resizes in place", () => {
    expect(nextCourtLabel(["Court 1", "Court 2", "Center Court"])).toBe(
      "Court 3"
    );
    expect(resizeCourtLabels(["Center Court"], 3)).toEqual([
      "Center Court",
      "Court 1",
      "Court 2",
    ]);
    expect(resizeCourtLabels(["A", "B", "C"], 1)).toEqual(["A"]);
    // Matches the API's 50-court limit.
    expect(resizeCourtLabels([], 80)).toHaveLength(50);
  });
});

describe("start date presets", () => {
  it("always offers a future Saturday 9 AM, the next one, and Sunday 10 AM", () => {
    // Saturday 10:00, after this week's 9 AM slot.
    const now = new Date(2027, 0, 2, 10, 0);
    const [thisSat, nextSat, sun] = startDatePresets(now);
    expect(thisSat?.date).toEqual(new Date(2027, 0, 9, 9, 0));
    expect(nextSat?.date).toEqual(new Date(2027, 0, 16, 9, 0));
    expect(sun?.date).toEqual(new Date(2027, 0, 3, 10, 0));
  });
});

describe("hosting", () => {
  const memberships = [
    membership("editor-club", "editor"),
    membership("owner-club", "owner"),
    membership("admin-club", "admin"),
  ];

  it("only lets owners and admins host", () => {
    expect(
      hostableMemberships(memberships).map(
        ({ organization }) => organization.id
      )
    ).toEqual(["owner-club", "admin-club"]);
  });

  it("preselects ?orgId when hostable, otherwise the first hostable club", () => {
    expect(pickDefaultOrganizationId(memberships, "admin-club")).toBe(
      "admin-club"
    );
    expect(pickDefaultOrganizationId(memberships, "editor-club")).toBe(
      "owner-club"
    );
    expect(pickDefaultOrganizationId(memberships, "missing")).toBe(
      "owner-club"
    );
    expect(pickDefaultOrganizationId([membership("x", "editor")])).toBe("");
  });
});

describe("presets and demo seed", () => {
  it("ships the three locked presets", () => {
    expect(
      wizardPresets.map(
        ({ bracketType, capacity, courtLabels, eventType }) => ({
          bracketType,
          capacity,
          courts: courtLabels.length,
          eventType,
        })
      )
    ).toEqual([
      {
        bracketType: "single_elimination",
        capacity: 16,
        courts: 3,
        eventType: "tournament",
      },
      {
        bracketType: "round_robin",
        capacity: 8,
        courts: 2,
        eventType: "tournament",
      },
      expect.objectContaining({ capacity: 24, eventType: "open_play" }),
    ]);
    expect(wizardPresets[2]?.entryFee).toBe("free");
  });

  it("caps demo seeding at 64 players", () => {
    expect(demoSeedPlayerCount(24)).toBe(24);
    expect(demoSeedPlayerCount(256)).toBe(64);
    expect(demoSeedPlayerCount(null)).toBe(64);
  });
});
