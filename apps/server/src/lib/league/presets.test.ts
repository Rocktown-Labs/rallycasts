import { describe, expect, it } from "vitest";

import {
  DEFAULT_LADDER_STEP_FLOOR,
  FLEXIBLE_CAP_MAX,
  LADDER_DEFAULT_SORT,
  LEAGUE_DEFAULT_SORT,
  PRESETS,
  SESSION_FORMATS,
  legacyFormatMirror,
  legacyFormatToModern,
  minimumEntrants,
  resolveLeagueDefaults,
  validateMaxUnits,
} from "./presets";

describe("PRESETS", () => {
  it("defines all four session formats", () => {
    expect(SESSION_FORMATS.toSorted()).toEqual([
      "fixed_shuffle",
      "pool_play",
      "social_rotate",
      "up_down_ladder",
    ]);
  });

  it("gives every preset plain-English summary and how-it-works copy", () => {
    for (const format of SESSION_FORMATS) {
      const preset = PRESETS[format];
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.summary.length).toBeGreaterThan(20);
      expect(preset.howItWorks.length).toBeGreaterThanOrEqual(2);
      for (const step of preset.howItWorks) {
        expect(step.length).toBeGreaterThan(10);
      }
    }
  });

  it("explains the ladder in terms of Steps and moving up or down", () => {
    const copy = [
      PRESETS.up_down_ladder.summary,
      ...PRESETS.up_down_ladder.howItWorks,
    ].join(" ");
    expect(copy).toMatch(/Step/u);
    expect(copy).toMatch(/move up/iu);
    expect(copy).toMatch(/move down/iu);
  });

  it("uses 11 points, win by 2, best of 1 by default", () => {
    for (const format of SESSION_FORMATS) {
      expect(PRESETS[format].defaultPointTarget).toBe(11);
      expect(PRESETS[format].defaultWinBy).toBe(2);
      expect(PRESETS[format].defaultBestOf).toBe(1);
    }
  });

  it("only the ladder preset lives in a ladder container", () => {
    expect(PRESETS.up_down_ladder.containerType).toBe("ladder");
    expect(PRESETS.up_down_ladder.usesPods).toBe(true);
    expect(PRESETS.social_rotate.containerType).toBe("league");
    expect(PRESETS.fixed_shuffle.containerType).toBe("league");
    expect(PRESETS.pool_play.containerType).toBe("league");
  });

  it("marks the team presets as needing teams", () => {
    expect(PRESETS.fixed_shuffle.requiresTeams).toBe(true);
    expect(PRESETS.pool_play.requiresTeams).toBe(true);
    expect(PRESETS.social_rotate.requiresTeams).toBe(false);
    expect(PRESETS.up_down_ladder.requiresTeams).toBe(false);
  });

  it("uses the ladder sort for ladders and the league sort otherwise", () => {
    expect(PRESETS.up_down_ladder.defaultSort).toEqual(LADDER_DEFAULT_SORT);
    expect(PRESETS.social_rotate.defaultSort).toEqual(LEAGUE_DEFAULT_SORT);
    expect(LADDER_DEFAULT_SORT[0]).toBe("ladder_step");
    expect(LEAGUE_DEFAULT_SORT[0]).toBe("win_pct");
  });

  it("defaults the ladder floor to 10 Steps", () => {
    expect(DEFAULT_LADDER_STEP_FLOOR).toBe(10);
  });
});

describe("resolveLeagueDefaults", () => {
  it("returns preset defaults for a doubles social league", () => {
    const result = resolveLeagueDefaults({
      containerType: "league",
      sessionFormat: "social_rotate",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.matchupType).toBe("doubles");
      expect(result.value.roundsPerNight).toBe(
        PRESETS.social_rotate.defaultRoundsPerNight
      );
      expect(result.value.bestOf).toBe(1);
      expect(result.value.sort).toEqual(LEAGUE_DEFAULT_SORT);
    }
  });

  it("plays one best-of-3 per night on a singles ladder", () => {
    const result = resolveLeagueDefaults({
      containerType: "ladder",
      matchupType: "singles",
      sessionFormat: "up_down_ladder",
    });
    expect(result.ok && result.value).toMatchObject({
      bestOf: 3,
      matchupType: "singles",
      roundsPerNight: 1,
    });
  });

  it("rejects a ladder container with a league format", () => {
    const result = resolveLeagueDefaults({
      containerType: "ladder",
      sessionFormat: "social_rotate",
    });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.code).toBe("VALIDATION_ERROR");
  });

  it("rejects the ladder format in a league container", () => {
    const result = resolveLeagueDefaults({
      containerType: "league",
      sessionFormat: "up_down_ladder",
    });
    expect(!result.ok && result.code).toBe("VALIDATION_ERROR");
  });

  it("rejects a matchup type the preset doesn't allow", () => {
    const result = resolveLeagueDefaults({
      containerType: "league",
      matchupType: "team",
      sessionFormat: "social_rotate",
    });
    expect(!result.ok && result.code).toBe("VALIDATION_ERROR");
  });

  it("allows team matchups in pool play", () => {
    const result = resolveLeagueDefaults({
      containerType: "league",
      matchupType: "team",
      sessionFormat: "pool_play",
    });
    expect(result.ok).toBe(true);
  });
});

describe("capacity", () => {
  it("needs 4 entrants for doubles and team, 2 for singles", () => {
    expect(minimumEntrants("doubles")).toBe(4);
    expect(minimumEntrants("team")).toBe(4);
    expect(minimumEntrants("singles")).toBe(2);
  });

  it.each([4, 5, 7, 10, 13, 16, 31, 32, 64, 128, 129, 512])(
    "accepts a flexible cap of %i",
    (cap) => {
      expect(validateMaxUnits(cap, "doubles")).toEqual({
        ok: true,
        value: cap,
      });
    }
  );

  it.each([0, 3, 513, 10.5, Number.NaN])("rejects a cap of %s", (cap) => {
    const result = validateMaxUnits(cap, "doubles");
    expect(!result.ok && result.code).toBe("VALIDATION_ERROR");
  });

  it("accepts a singles cap of 2", () => {
    expect(validateMaxUnits(2, "singles").ok).toBe(true);
    expect(FLEXIBLE_CAP_MAX).toBe(512);
  });
});

describe("legacy format mapping", () => {
  it("mirrors the modern model into the legacy column", () => {
    expect(legacyFormatMirror("ladder", "up_down_ladder", "doubles")).toBe(
      "ladder"
    );
    expect(legacyFormatMirror("league", "pool_play", "team")).toBe("squad_ab");
    expect(legacyFormatMirror("league", "social_rotate", "singles")).toBe(
      "singles"
    );
    expect(legacyFormatMirror("league", "social_rotate", "doubles")).toBe(
      "doubles_fixed"
    );
    expect(legacyFormatMirror("league", "fixed_shuffle", "doubles")).toBe(
      "doubles_fixed"
    );
  });

  it("reads every legacy value into the modern model", () => {
    expect(legacyFormatToModern("ladder")).toEqual({
      containerType: "ladder",
      matchupType: "doubles",
      sessionFormat: "up_down_ladder",
    });
    expect(legacyFormatToModern("singles").sessionFormat).toBe("social_rotate");
    expect(legacyFormatToModern("squad_ab").sessionFormat).toBe("pool_play");
    expect(legacyFormatToModern("mlp_draft").matchupType).toBe("team");
    expect(legacyFormatToModern("doubles_fixed").sessionFormat).toBe(
      "fixed_shuffle"
    );
    expect(legacyFormatToModern("unknown").sessionFormat).toBe("fixed_shuffle");
  });
});
