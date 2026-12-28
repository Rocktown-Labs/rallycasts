import { describe, expect, it } from "vitest";

import { formatLeagueTime } from "@/lib/league-labels";
import {
  formatClockTime,
  formatDateAndTime,
  formatHourLabel,
  formatTimeOfDay,
} from "@/lib/time-format";

const evening = Date.UTC(2027, 0, 9, 18, 30);

describe("times follow the viewer's clock", () => {
  it("shows 12-hour times with AM/PM", () => {
    expect(formatClockTime("18:30", { hour24: false })).toBe("6:30 PM");
    expect(formatClockTime("09:05", { hour24: false })).toBe("9:05 AM");
    expect(formatTimeOfDay(evening, { hour24: false, timeZone: "UTC" })).toBe(
      "6:30 PM"
    );
    expect(formatHourLabel(0, { hour24: false })).toBe("12 AM");
  });

  it("shows 24-hour times when that's the viewer's clock", () => {
    expect(formatClockTime("18:30", { hour24: true })).toBe("18:30");
    expect(formatTimeOfDay(evening, { hour24: true, timeZone: "UTC" })).toBe(
      "18:30"
    );
    expect(formatHourLabel(18, { hour24: true })).toBe("18:00");
  });

  it("keeps the date with the time", () => {
    expect(formatDateAndTime(evening, { hour24: false, timeZone: "UTC" })).toBe(
      "Sat, Jan 9, 6:30 PM"
    );
  });

  it("rejects times that aren't HH:MM", () => {
    expect(formatClockTime("25:00")).toBeNull();
    expect(formatClockTime("soon")).toBeNull();
    expect(formatLeagueTime(null)).toBeNull();
  });
});
