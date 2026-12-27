// @ts-expect-error -- bun:test types are provided at runtime by Bun
import { describe, expect, it } from "bun:test";

import { formatLeagueRhythm } from "@/lib/league-labels";
import {
  formatClockTime,
  formatDateAndTime,
  formatHourLabel,
  formatTimeOfDay,
  uses24HourClock,
} from "@/lib/time-format";

const evening = Date.UTC(2027, 0, 9, 18, 30);

describe("native times follow the phone's clock", () => {
  it("shows 12-hour times with AM/PM", () => {
    expect(formatClockTime("18:30", { hour24: false })).toBe("6:30 PM");
    expect(formatTimeOfDay(evening, { hour24: false, timeZone: "UTC" })).toBe(
      "6:30 PM"
    );
    expect(formatHourLabel(12, { hour24: false })).toBe("12 PM");
  });

  it("shows 24-hour times when the phone uses them", () => {
    expect(formatClockTime("18:30", { hour24: true })).toBe("18:30");
    expect(
      formatDateAndTime(evening, { hour24: true, timeZone: "UTC" })
    ).toBe("Sat, Jan 9, 18:30");
  });

  it("never shows a raw stored time in a league rhythm", () => {
    const expected = uses24HourClock() ? "Tuesdays · 18:30" : "Tuesdays · 6:30 PM";
    expect(formatLeagueRhythm(2, "18:30")).toBe(expected);
  });
});
