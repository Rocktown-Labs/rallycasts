import { describe, expect, it } from "vitest";

import { safeRedirectPath } from "@/components/sign-in-form";
import {
  dollarsToCents,
  formatEntryFee,
  formatLeagueCapacity,
  formatLeagueRhythm,
  formatLeagueTime,
  leagueJoinUrl,
  parseLeagueCapacity,
  LEAGUE_PRESETS,
} from "@/lib/league-labels";

import { groupOrganizerLeagues } from "../organizer/league-groups";
import {
  buildSettingsPatch,
  settingsFormFor,
} from "../organizer/league-settings";
import {
  applyPreset,
  buildCreatePayload,
  initialWizardState,
  operationsErrors,
  stepTwoErrors,
} from "../wizard/wizard-state";
import { makeLeague } from "./fixtures";

describe("league label helpers", () => {
  it("formats times, fees and rhythm", () => {
    expect(formatLeagueTime("18:30")).toBe("6:30 PM");
    expect(formatLeagueTime("00:05")).toBe("12:05 AM");
    expect(formatEntryFee(0)).toBe("Free");
    expect(formatEntryFee(2000)).toBe("$20 entry");
    expect(formatEntryFee(2050)).toBe("$20.50 entry");
    expect(formatLeagueRhythm({ dayOfWeek: 2, startTime: "18:30" })).toBe(
      "Tuesdays at 6:30 PM"
    );
  });

  it("parses dollars and capacity", () => {
    expect(dollarsToCents("")).toBe(0);
    expect(dollarsToCents("20.5")).toBe(2050);
    expect(dollarsToCents("abc")).toBeNull();
    expect(parseLeagueCapacity("3")).toBeNull();
    expect(parseLeagueCapacity("128")).toBe(128);
    expect(parseLeagueCapacity("513")).toBeNull();
  });

  it("counts players vs teams", () => {
    expect(formatLeagueCapacity(makeLeague())).toBe("6 of 24 players");
    expect(
      formatLeagueCapacity({
        currentUnits: 1,
        maxUnits: null,
        sessionFormat: "pool_play",
      })
    ).toBe("1 team");
  });

  it("only adds the invite code for non-public leagues", () => {
    expect(
      leagueJoinUrl("https://x.test", {
        id: "a",
        joinCode: "C",
        visibility: "public",
      })
    ).toBe("https://x.test/leagues/a");
    expect(
      leagueJoinUrl("https://x.test", {
        id: "a",
        joinCode: "C",
        visibility: "private",
      })
    ).toBe("https://x.test/leagues/a?code=C");
  });
});

describe("wizard state", () => {
  it("needs a preset and valid numbers before building a payload", () => {
    const base = {
      ...initialWizardState("org-1"),
      locationLabel: "Park",
      name: "Night",
    };
    expect(buildCreatePayload(base)).toBeNull();
    const [preset] = LEAGUE_PRESETS;
    if (!preset) {
      throw new Error("presets missing");
    }
    const ready = applyPreset(base, preset);
    expect(buildCreatePayload(ready)).toMatchObject({
      courtLabels: ["Court 1", "Court 2", "Court 3", "Court 4"],
      entryFeeCents: 0,
      maxUnits: preset.defaultMaxUnits,
      organizationId: "org-1",
    });
    expect(buildCreatePayload({ ...ready, maxUnits: "2" })).toBeNull();
  });
});

describe("organizer groups", () => {
  it("sorts leagues into Active, Ladders, Recruiting and Closed", () => {
    const groups = groupOrganizerLeagues([
      { containerType: "league", status: "active" },
      { containerType: "ladder", status: "active" },
      { containerType: "league", status: "drafting" },
      { containerType: "ladder", status: "cancelled" },
    ]);
    expect(groups.active).toHaveLength(1);
    expect(groups.ladders).toHaveLength(1);
    expect(groups.recruiting).toHaveLength(1);
    expect(groups.closed).toHaveLength(1);
  });
});

describe("settings patch", () => {
  const league = makeLeague() as unknown as Parameters<
    typeof buildSettingsPatch
  >[0];
  const form = settingsFormFor(league);

  it("sends only changed fields", () => {
    expect(buildSettingsPatch(league, form)).toEqual({});
    expect(
      buildSettingsPatch(league, { ...form, maxUnits: "32", name: "New" })
    ).toEqual({
      maxUnits: 32,
      name: "New",
    });
  });

  it("returns a readable error for bad input", () => {
    expect(buildSettingsPatch(league, { ...form, maxUnits: "2" })).toBe(
      "Size must be a number from 4 to 512."
    );
  });
});

describe("hands-off park settings", () => {
  const [preset] = LEAGUE_PRESETS;
  const ready = () => {
    if (!preset) {
      throw new Error("presets missing");
    }
    return applyPreset(
      {
        ...initialWizardState("org-1"),
        locationLabel: "Park",
        name: "Night",
        timeZone: "America/Chicago",
      },
      preset
    );
  };

  it("always sends the time zone and only sends park fields when hands-off", () => {
    const staffed = buildCreatePayload(ready());
    expect(staffed).toMatchObject({ timeZone: "America/Chicago" });
    expect(staffed).not.toHaveProperty("operationMode");
    expect(
      buildCreatePayload({
        ...ready(),
        matchWindowDays: "10",
        operationMode: "autonomous",
      })
    ).toMatchObject({
      matchWindowDays: 10,
      operationMode: "autonomous",
      startTrigger: "on_full",
    });
  });

  it("needs a valid zone, a 3 to 14 day window and a start date for scheduled starts", () => {
    expect(
      buildCreatePayload({ ...ready(), timeZone: "Mars/Base" })
    ).toBeNull();
    const auto = { ...ready(), operationMode: "autonomous" as const };
    expect(operationsErrors({ ...auto, matchWindowDays: "2" })).toHaveProperty(
      "matchWindowDays"
    );
    expect(
      operationsErrors({ ...auto, startTrigger: "scheduled" })
    ).toHaveProperty("seasonStartDate");
    expect(
      operationsErrors({
        ...auto,
        seasonStartDate: "2027-03-01",
        startTrigger: "scheduled",
      })
    ).toEqual({});
  });

  it("patches mode changes and the start date in the league zone", () => {
    const league = makeLeague({
      timeZone: "America/Chicago",
    }) as unknown as Parameters<typeof buildSettingsPatch>[0];
    expect(
      buildSettingsPatch(league, {
        ...settingsFormFor(league),
        operationMode: "autonomous",
        seasonStartDate: "2027-03-01",
        startTrigger: "scheduled",
      })
    ).toEqual({
      operationMode: "autonomous",
      seasonStartAt: "2027-03-01T18:00:00.000Z",
      startTrigger: "scheduled",
    });
    expect(
      buildSettingsPatch(league, {
        ...settingsFormFor(league),
        timeZone: "Nope/Zone",
      })
    ).toBe("Use a time zone like America/Chicago.");
    expect(
      buildSettingsPatch(league, { ...settingsFormFor(league), timeZone: "" })
    ).toEqual({});
  });

  it("anchors the wizard start date to noon in the league zone", () => {
    expect(
      buildCreatePayload({ ...ready(), seasonStartDate: "2027-03-01" })
        ?.seasonStartAt
    ).toEqual(new Date("2027-03-01T18:00:00.000Z"));
    expect(
      operationsErrors({
        ...ready(),
        operationMode: "autonomous",
        seasonStartDate: "2027-02-31",
        startTrigger: "scheduled",
      })
    ).toHaveProperty("seasonStartDate");
  });
});

describe("review fixes", () => {
  it("gives hidden leagues no join link", () => {
    expect(
      leagueJoinUrl("https://x.test", {
        id: "a",
        joinCode: "C",
        visibility: "hidden",
      })
    ).toBeNull();
  });

  it("rejects off-site sign-in redirects", () => {
    expect(safeRedirectPath("/leagues/a?code=C")).toBe("/leagues/a?code=C");
    expect(safeRedirectPath("//evil.test")).toBeNull();
    expect(safeRedirectPath("/\\evil.test")).toBeNull();
    expect(safeRedirectPath("https://evil.test")).toBeNull();
    expect(safeRedirectPath()).toBeNull();
  });

  it("caps the entry fee and needs valid courts", () => {
    const [preset] = LEAGUE_PRESETS;
    if (!preset) {
      throw new Error("presets missing");
    }
    const ready = applyPreset(
      { ...initialWizardState("org-1"), locationLabel: "Park", name: "Night" },
      preset
    );
    expect(stepTwoErrors({ ...ready, entryFee: "20000" }).entryFee).toBe(
      "Entry fee can be at most $10000."
    );
    expect(buildCreatePayload({ ...ready, courtCount: "0" })).toBeNull();
    expect(buildCreatePayload({ ...ready, name: "" })).toBeNull();
  });

  it("keeps custom court names when adding courts", () => {
    const league = makeLeague({
      courtLabels: ["Center", "Back"],
    }) as unknown as Parameters<typeof buildSettingsPatch>[0];
    const patch = buildSettingsPatch(league, {
      ...settingsFormFor(league),
      courtCount: "3",
    });
    expect(patch).toEqual({ courtLabels: ["Center", "Back", "Court 3"] });
  });
});

describe("redirect guard edge cases", () => {
  it("rejects control-character and encoded tricks", () => {
    expect(safeRedirectPath("/\t/evil.test")).toBeNull();
    expect(safeRedirectPath("/%2F%2Fevil.test")).toBe("/%2F%2Fevil.test");
  });
});
