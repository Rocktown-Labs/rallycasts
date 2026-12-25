// @ts-expect-error -- bun:test types are provided at runtime by Bun
import { describe, expect, it } from "bun:test";

import {
  MAX_ENTRY_FEE_CENTS,
  bracketPreviewText,
  feeBreakdown,
  formatCents,
  normalizeCourtLabels,
  parseCapacity,
  parseEntryFeeCents,
  roundRobinMath,
  singleEliminationMath,
  supportsUnlimitedCapacity,
} from "../lib/event-wizard";

describe("event-wizard capacity & bracket math", () => {
  it("parses whole-number capacities >= 2 and rejects invalid values", () => {
    expect(parseCapacity("2")).toBe(2);
    expect(parseCapacity("16")).toBe(16);
    expect(parseCapacity("128")).toBe(128);
    expect(parseCapacity("256")).toBe(256);
    expect(parseCapacity("1")).toBeNull();
    expect(parseCapacity("0")).toBeNull();
    expect(parseCapacity("-4")).toBeNull();
    expect(parseCapacity("12.5")).toBeNull();
    expect(parseCapacity("abc")).toBeNull();
  });

  it("computes single-elimination bracket size, rounds, matches, and byes", () => {
    expect(singleEliminationMath(16)).toEqual({
      bracketSize: 16,
      byes: 0,
      format: "single_elimination",
      matches: 15,
      roundNames: ["R16", "QF", "SF", "Final"],
      rounds: 4,
    });
    expect(singleEliminationMath(12)).toEqual({
      bracketSize: 16,
      byes: 4,
      format: "single_elimination",
      matches: 15 - 4,
      roundNames: ["R16", "QF", "SF", "Final"],
      rounds: 4,
    });
  });

  it("computes round-robin rounds, matches, and large-draw advisory", () => {
    expect(roundRobinMath(8)).toEqual({
      advisory: false,
      format: "round_robin",
      matches: 28,
      matchesPerPlayer: 7,
      rounds: 7,
    });
    expect(roundRobinMath(17).advisory).toBe(true);
    expect(roundRobinMath(5).rounds).toBe(5);
  });

  it("formats live bracket preview text and unlimited support", () => {
    expect(bracketPreviewText("single_elimination", 16)).toContain(
      "16-player Single Elimination"
    );
    expect(bracketPreviewText("round_robin", 8)).toContain(
      "8-player Round Robin"
    );
    expect(supportsUnlimitedCapacity("open_play")).toBe(true);
    expect(supportsUnlimitedCapacity("clinic")).toBe(true);
    expect(supportsUnlimitedCapacity("tournament")).toBe(false);
    expect(supportsUnlimitedCapacity("league")).toBe(false);
  });

  it("parses entry fees up to $10,000 and computes 10% platform fee breakdown", () => {
    expect(parseEntryFeeCents("")).toBe(0);
    expect(parseEntryFeeCents("25")).toBe(2500);
    expect(parseEntryFeeCents("10000")).toBe(MAX_ENTRY_FEE_CENTS);
    expect(parseEntryFeeCents("10000.01")).toBeNull();
    expect(parseEntryFeeCents("-5")).toBeNull();

    expect(feeBreakdown(5000, 16)).toEqual({
      feeCents: 500,
      grossCents: 80_000,
      netPerPlayerCents: 4500,
      projectedNetCents: 72_000,
      projectedPlatformFeeCents: 8000,
    });
    expect(feeBreakdown(5000, null).projectedNetCents).toBeNull();
    expect(formatCents(4500)).toBe("$45.00");
  });

  it("deduplicates and trims court labels", () => {
    expect(
      normalizeCourtLabels([" Court 1 ", "court 1", "", "Center Court"])
    ).toEqual(["Court 1", "Center Court"]);
  });
});
