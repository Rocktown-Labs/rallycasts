// @ts-expect-error -- bun:test types are provided at runtime by Bun
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  LEAGUE_FORMAT_PRESETS,
  formatLeagueRhythm,
  leagueCapacityCopy,
  leagueStatusLabel,
} from "../lib/league-labels";
import {
  formatDueCountdown,
  formatStepDelta,
  validateGameScore,
  validateMatchGames,
} from "../lib/league-ops";
import { isNativeNotificationHref } from "../lib/notification-routes";

const NATIVE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const GUARDED_FILES = [
  "app/(tabs)/events.tsx",
  "app/leagues/index.tsx",
  "app/leagues/[id].tsx",
  "components/leagues/announcements-card.tsx",
  "app/leagues/[id]/matches/[matchupId].tsx",
  "app/leagues/check-in/[token].tsx",
  "app/u/matches.tsx",
  "app/u/me.tsx",
  "app/u/organizer.tsx",
  "app/u/organizer/leagues/index.tsx",
  "app/u/organizer/leagues/new.tsx",
  "app/u/organizer/leagues/[id].tsx",
  "app/u/organizer/leagues/[id]/roster.tsx",
  "app/u/organizer/leagues/[id]/schedule.tsx",
  "app/u/organizer/leagues/[id]/check-in.tsx",
  "app/u/organizer/leagues/[id]/matchups.tsx",
  "app/u/organizer/leagues/[id]/standings.tsx",
  "app/u/organizer/leagues/[id]/playoffs.tsx",
  "components/leagues/check-in-qr-card.tsx",
  "components/leagues/league-card.tsx",
  "components/leagues/league-wizard.tsx",
  "components/leagues/ops-ui.tsx",
  "components/leagues/score-entry-sheet.tsx",
  "components/leagues/step-delta.tsx",
  "lib/hooks/use-league-operations.ts",
  "lib/league-labels.ts",
  "lib/league-ops.ts",
];

describe("mobile leagues design guardrails", () => {
  it("forbids neon lime (#bcdf21 / brand-yellow) and gradients in all league surfaces", () => {
    for (const relPath of GUARDED_FILES) {
      const content = readFileSync(resolve(NATIVE_ROOT, relPath), "utf8");
      expect(content).not.toMatch(/#bcdf21/iu);
      expect(content).not.toMatch(/brand-yellow/u);
      expect(content).not.toMatch(/bg-gradient-/u);
      expect(content).not.toMatch(/bg-linear-/u);
    }
  });

  it("never displays user-facing 'units' strings", () => {
    for (const relPath of GUARDED_FILES) {
      const content = readFileSync(resolve(NATIVE_ROOT, relPath), "utf8");
      // Allow internal API property names (`maxUnits`, `currentUnits`), but forbid
      // standalone user-facing "units" / "Units" copy.
      expect(content).not.toMatch(/(?<![a-zA-Z])units(?![a-zA-Z])/iu);
    }
  });
});

describe("leagueCapacityCopy & labels", () => {
  it("returns Players for individual formats and Teams for team formats", () => {
    expect(leagueCapacityCopy({ sessionFormat: "social_rotate" })).toEqual({
      label: "Max players (4–512)",
      plural: "players",
      singular: "player",
    });
    expect(leagueCapacityCopy({ sessionFormat: "up_down_ladder" })).toEqual({
      label: "Max players (4–512)",
      plural: "players",
      singular: "player",
    });
    expect(leagueCapacityCopy({ sessionFormat: "fixed_shuffle" })).toEqual({
      label: "Max teams (4–512)",
      plural: "teams",
      singular: "team",
    });
    expect(leagueCapacityCopy({ matchupType: "team" })).toEqual({
      label: "Max teams (4–512)",
      plural: "teams",
      singular: "team",
    });
  });

  it("includes plain-English Ladder Steps explanation and readable status/rhythm", () => {
    const ladder = LEAGUE_FORMAT_PRESETS.find(
      (preset) => preset.format === "up_down_ladder"
    );
    expect(ladder?.howItWorks).toContain("Top 2 move up 1 Step");
    expect(leagueStatusLabel("recruiting")).toBe("Open");
    expect(formatLeagueRhythm(2, "18:30")).toMatch(/^Tuesdays · (6:30 PM|18:30)$/u);
  });
});

describe("isNativeNotificationHref", () => {
  it("routes league, park match, and organizer league links natively", () => {
    expect(isNativeNotificationHref("/leagues")).toBe(true);
    expect(isNativeNotificationHref("/leagues/lg-123")).toBe(true);
    expect(isNativeNotificationHref("/leagues/lg-123?code=ABC123")).toBe(true);
    expect(isNativeNotificationHref("/leagues/lg-123/matches/m-1")).toBe(true);
    expect(isNativeNotificationHref("/leagues/check-in/tok-99")).toBe(true);
    expect(isNativeNotificationHref("/u/matches")).toBe(true);
    expect(isNativeNotificationHref("/u/organizer/leagues")).toBe(true);
    expect(isNativeNotificationHref("/u/organizer/leagues/new")).toBe(true);
    expect(isNativeNotificationHref("/u/organizer/leagues/lg-123")).toBe(true);
    expect(isNativeNotificationHref("/u/organizer/leagues/lg-123/roster")).toBe(true);
    expect(isNativeNotificationHref("/u/organizer/leagues/lg-123/schedule")).toBe(true);
    expect(isNativeNotificationHref("/u/organizer/leagues/lg-123/check-in")).toBe(true);
    expect(isNativeNotificationHref("/u/organizer/leagues/lg-123/matchups")).toBe(true);
    expect(isNativeNotificationHref("/u/organizer/leagues/lg-123/standings")).toBe(true);
    expect(isNativeNotificationHref("/u/organizer/leagues/lg-123/playoffs")).toBe(true);
    expect(isNativeNotificationHref("/unknown/web-only-path")).toBe(false);
  });
});

describe("Wave 4 league ops helpers", () => {
  it("formats ladder step deltas accurately", () => {
    expect(formatStepDelta({ ladderStep: 2, previousStep: 4, stepDelta: 2 })).toEqual({
      direction: "up",
      text: "Step 4 → Step 2 (+2)",
    });
    expect(formatStepDelta({ ladderStep: 1, previousStep: null, stepDelta: null })).toEqual({
      direction: "top",
      text: "Step 1 · Top",
    });
    expect(formatStepDelta({ ladderStep: 5, previousStep: 5, stepDelta: 0 })).toEqual({
      direction: "held",
      text: "Step 5 (held)",
    });
  });

  it("validates deuce and best-of match scores", () => {
    expect(validateGameScore(11, 9, { pointTarget: 11, winBy: 2 }).valid).toBe(true);
    expect(validateGameScore(11, 10, { pointTarget: 11, winBy: 2 }).valid).toBe(false);
    expect(validateGameScore(12, 10, { pointTarget: 11, winBy: 2 }).valid).toBe(true);
    expect(
      validateMatchGames(
        [
          { a: 11, b: 8 },
          { a: 11, b: 7 },
        ],
        { bestOf: 3, pointTarget: 11, winBy: 2 }
      ).valid
    ).toBe(true);
    expect(
      validateMatchGames(
        [
          { a: 11, b: 8 },
          { a: 11, b: 7 },
          { a: 11, b: 5 },
        ],
        { bestOf: 3, pointTarget: 11, winBy: 2 }
      ).valid
    ).toBe(false);
  });

  it("formats due countdown labels", () => {
    const now = Date.UTC(2026, 0, 1, 12, 0, 0);
    expect(formatDueCountdown(new Date(now - 60_000).toISOString(), now)).toBe("Overdue");
    expect(formatDueCountdown(new Date(now + 4 * 3_600_000).toISOString(), now)).toBe("Due in 4h");
    expect(formatDueCountdown(new Date(now + 3 * 86_400_000).toISOString(), now)).toBe("Due in 3d");
  });
});
