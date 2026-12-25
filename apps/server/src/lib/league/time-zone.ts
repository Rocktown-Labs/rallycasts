/**
 * DST-aware IANA time zone helpers built on native `Intl.DateTimeFormat`.
 * Zero extra dependencies; safe inside Workers and tests.
 */

export const DEFAULT_TIME_ZONE = "UTC";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ZonedDateTimeParts {
  day: number;
  hour: number;
  minute: number;
  month: number;
  second: number;
  year: number;
}

export interface WallClockInput {
  day: number;
  /** 0–23; defaults to 0. */
  hour?: number;
  /** 0–999; defaults to 0. */
  millisecond?: number;
  /** 0–59; defaults to 0. */
  minute?: number;
  /** Calendar month, 1–12. */
  month: number;
  /** 0–59; defaults to 0. */
  second?: number;
  /** Optional IANA zone when not passed as the second argument. */
  timeZone?: null | string;
  year: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();
const validTimeZoneCache = new Map<string, string>();

const getFormatter = (timeZone: string): Intl.DateTimeFormat => {
  const cached = formatterCache.get(timeZone);
  if (cached) {
    return cached;
  }
  const formatter = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    second: "2-digit",
    timeZone,
    year: "numeric",
  });
  formatterCache.set(timeZone, formatter);
  return formatter;
};

const resolveCanonicalTimeZone = (timeZone: string): null | string => {
  const trimmed = timeZone.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const cached = validTimeZoneCache.get(trimmed);
  if (cached !== undefined) {
    return cached;
  }
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: trimmed,
    });
    const canonical = formatter.resolvedOptions().timeZone || null;
    if (canonical) {
      validTimeZoneCache.set(trimmed, canonical);
    }
    return canonical;
  } catch {
    return null;
  }
};

export const isValidIanaTimeZone = (timeZone: unknown): timeZone is string =>
  typeof timeZone === "string" && resolveCanonicalTimeZone(timeZone) !== null;

/** Null/undefined/invalid zones fall back to UTC for legacy rows. */
export const resolveTimeZone = (timeZone?: null | string): string => {
  if (typeof timeZone !== "string") {
    return DEFAULT_TIME_ZONE;
  }
  return resolveCanonicalTimeZone(timeZone) ?? DEFAULT_TIME_ZONE;
};

/** Wall-clock components of a UTC instant in the requested zone. */
export const getZonedDateTimeParts = (
  utcMs: number,
  timeZone?: null | string
): ZonedDateTimeParts => {
  const parts = getFormatter(resolveTimeZone(timeZone)).formatToParts(
    new Date(utcMs)
  );
  const values: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      values[part.type] = Number(part.value);
    }
  }
  return {
    day: values.day ?? 1,
    hour: (values.hour ?? 0) % 24,
    minute: values.minute ?? 0,
    month: values.month ?? 1,
    second: values.second ?? 0,
    year: values.year ?? 1970,
  };
};

/** "YYYY-MM-DD" in the zone; used for local skip-date comparisons. */
export const formatZonedDateKey = (
  utcMs: number,
  timeZone?: null | string
): string => {
  const { day, month, year } = getZonedDateTimeParts(utcMs, timeZone);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

const getOffsetMs = (utcMs: number, timeZone: string): number => {
  const { day, hour, minute, month, second, year } = getZonedDateTimeParts(
    utcMs,
    timeZone
  );
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const truncated = Math.floor(utcMs / 1000) * 1000;
  return asUtc - truncated;
};

const normalizeInput = (input: WallClockInput) => ({
  day: input.day,
  hour: input.hour ?? 0,
  millisecond: input.millisecond ?? 0,
  minute: input.minute ?? 0,
  month: input.month,
  second: input.second ?? 0,
  year: input.year,
});

const wallClockMatches = (
  utcMs: number,
  normalized: ReturnType<typeof normalizeInput>,
  timeZone: string
): boolean => {
  const parts = getZonedDateTimeParts(utcMs, timeZone);
  return (
    parts.year === normalized.year &&
    parts.month === normalized.month &&
    parts.day === normalized.day &&
    parts.hour === normalized.hour &&
    parts.minute === normalized.minute &&
    parts.second === normalized.second
  );
};

/**
 * Converts a local wall-clock date/time in an IANA zone to UTC milliseconds.
 *
 * DST disambiguation follows the "compatible" rule: ambiguous fall-back times
 * resolve to the earlier occurrence; nonexistent spring-forward times shift
 * forward by the gap (for example 02:30 becomes 03:30 local). Null/undefined
 * zones fall back to UTC.
 */
export const zonedWallClockToUtcMs = (
  input: WallClockInput,
  timeZone?: null | string
): number => {
  const tz = resolveTimeZone(
    timeZone === undefined ? input.timeZone : timeZone
  );
  const normalized = normalizeInput(input);
  const utcGuess = Date.UTC(
    normalized.year,
    normalized.month - 1,
    normalized.day,
    normalized.hour,
    normalized.minute,
    normalized.second,
    normalized.millisecond
  );
  if (!Number.isFinite(utcGuess)) {
    throw new RangeError("Invalid wall-clock date/time values");
  }

  // Sample offsets on both sides of the target day so DST transitions inside
  // the day are covered without iterative oscillation in skipped hours.
  const offsetBefore = getOffsetMs(utcGuess - DAY_MS, tz);
  const offsetAfter = getOffsetMs(utcGuess + DAY_MS, tz);
  const candidates = [
    ...new Set([utcGuess - offsetBefore, utcGuess - offsetAfter]),
  ].toSorted((a, b) => a - b);
  const matching = candidates.filter((candidate) =>
    wallClockMatches(candidate, normalized, tz)
  );
  if (matching.length > 0) {
    return matching[0] ?? candidates[0] ?? utcGuess;
  }
  // Spring-forward gap: interpret with the pre-transition offset, which moves
  // the nonexistent wall time forward to the first valid local instant.
  return utcGuess - offsetBefore;
};
