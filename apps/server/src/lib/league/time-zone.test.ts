import { describe, expect, it } from "vitest";

import {
  DEFAULT_TIME_ZONE,
  formatZonedDateKey,
  getZonedDateTimeParts,
  isValidIanaTimeZone,
  resolveTimeZone,
  zonedWallClockToUtcMs,
} from "./time-zone";

describe("isValidIanaTimeZone", () => {
  it("accepts IANA zones and rejects junk or empty values", () => {
    expect(isValidIanaTimeZone("America/Chicago")).toBe(true);
    expect(isValidIanaTimeZone("UTC")).toBe(true);
    expect(isValidIanaTimeZone("Europe/Riga")).toBe(true);
    expect(isValidIanaTimeZone("Not/A_Zone")).toBe(false);
    expect(isValidIanaTimeZone("")).toBe(false);
    expect(isValidIanaTimeZone("   ")).toBe(false);
    expect(isValidIanaTimeZone(null)).toBe(false);
    expect(isValidIanaTimeZone()).toBe(false);
    expect(isValidIanaTimeZone(42)).toBe(false);
  });
});

describe("resolveTimeZone", () => {
  it("falls back to UTC for null, undefined, or invalid zones", () => {
    expect(resolveTimeZone("America/Chicago")).toBe("America/Chicago");
    expect(resolveTimeZone("  America/New_York  ")).toBe("America/New_York");
    expect(resolveTimeZone(null)).toBe(DEFAULT_TIME_ZONE);
    expect(resolveTimeZone()).toBe(DEFAULT_TIME_ZONE);
    expect(resolveTimeZone("")).toBe(DEFAULT_TIME_ZONE);
    expect(resolveTimeZone("Mars/Olympus_Mons")).toBe(DEFAULT_TIME_ZONE);
    expect(resolveTimeZone("america/chicago")).toBe("America/Chicago");
  });
});

describe("zonedWallClockToUtcMs", () => {
  // America/Chicago: CST = UTC-6, CDT = UTC-5.
  // 2026 DST transitions: spring forward Mar 8 02:00, fall back Nov 1 02:00.

  it("converts winter wall time using CST", () => {
    const ms = zonedWallClockToUtcMs(
      { day: 15, hour: 18, minute: 30, month: 1, year: 2026 },
      "America/Chicago"
    );
    expect(new Date(ms).toISOString()).toBe("2026-01-16T00:30:00.000Z");
  });

  it("converts summer wall time using CDT", () => {
    const ms = zonedWallClockToUtcMs(
      { day: 15, hour: 18, minute: 30, month: 7, year: 2026 },
      "America/Chicago"
    );
    expect(new Date(ms).toISOString()).toBe("2026-07-15T23:30:00.000Z");
  });

  it("defaults to UTC when the zone is null or undefined", () => {
    const input = { day: 3, hour: 18, minute: 30, month: 3, year: 2026 };
    const expected = "2026-03-03T18:30:00.000Z";
    expect(new Date(zonedWallClockToUtcMs(input, null)).toISOString()).toBe(
      expected
    );
    expect(new Date(zonedWallClockToUtcMs(input)).toISOString()).toBe(expected);
    expect(new Date(zonedWallClockToUtcMs(input)).toISOString()).toBe(expected);
  });

  it("shifts nonexistent spring-forward wall times forward by the gap", () => {
    // 2026-03-08 02:30 does not exist in America/Chicago; compatible rule
    // resolves it to 03:30 CDT = 08:30Z.
    const ms = zonedWallClockToUtcMs(
      { day: 8, hour: 2, minute: 30, month: 3, year: 2026 },
      "America/Chicago"
    );
    expect(new Date(ms).toISOString()).toBe("2026-03-08T08:30:00.000Z");
    expect(getZonedDateTimeParts(ms, "America/Chicago")).toMatchObject({
      day: 8,
      hour: 3,
      minute: 30,
      month: 3,
      year: 2026,
    });
  });

  it("resolves ambiguous fall-back wall times to the earlier instant", () => {
    // 2026-11-01 01:30 occurs twice: 06:30Z (CDT) and 07:30Z (CST).
    const ms = zonedWallClockToUtcMs(
      { day: 1, hour: 1, minute: 30, month: 11, year: 2026 },
      "America/Chicago"
    );
    expect(new Date(ms).toISOString()).toBe("2026-11-01T06:30:00.000Z");
    expect(getZonedDateTimeParts(ms, "America/Chicago")).toMatchObject({
      day: 1,
      hour: 1,
      minute: 30,
      month: 11,
      year: 2026,
    });
  });

  it("accepts the time zone inside the wall-clock input", () => {
    const ms = zonedWallClockToUtcMs({
      day: 15,
      hour: 18,
      minute: 30,
      month: 7,
      timeZone: "America/Chicago",
      year: 2026,
    });
    expect(new Date(ms).toISOString()).toBe("2026-07-15T23:30:00.000Z");
  });

  it("treats an explicit null zone as UTC even when input has a zone", () => {
    const ms = zonedWallClockToUtcMs(
      {
        day: 15,
        hour: 18,
        minute: 30,
        month: 7,
        timeZone: "America/Chicago",
        year: 2026,
      },
      null
    );
    expect(new Date(ms).toISOString()).toBe("2026-07-15T18:30:00.000Z");
  });

  it("formats local date keys and wall-clock parts", () => {
    const ms = Date.parse("2026-03-10T23:30:00.000Z");
    expect(getZonedDateTimeParts(ms, "America/Chicago")).toMatchObject({
      day: 10,
      hour: 18,
      minute: 30,
      month: 3,
      year: 2026,
    });
    expect(formatZonedDateKey(ms, "America/Chicago")).toBe("2026-03-10");
    expect(formatZonedDateKey(ms, "UTC")).toBe("2026-03-10");
    // Late UTC evening is already the next day in Riga (UTC+2 in winter).
    const lateUtc = Date.parse("2026-01-15T23:30:00.000Z");
    expect(formatZonedDateKey(lateUtc, "Europe/Riga")).toBe("2026-01-16");
  });
});
