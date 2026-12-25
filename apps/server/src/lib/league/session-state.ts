import {
  formatZonedDateKey,
  getZonedDateTimeParts,
  resolveTimeZone,
  zonedWallClockToUtcMs,
} from "./time-zone";
import type { GeneratedBye, SessionPlanState } from "./types";

/** Keeps plan state small enough to store as JSON on the session row. */
export const HISTORY_CAP = 4096;

const WEEK_DAYS = 7;
const MAX_SCHEDULE_ITERATIONS = 1000;

const dedupeCapped = (values: string[]): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  // Walk newest-first so the cap drops the oldest entries.
  for (let index = values.length - 1; index >= 0; index -= 1) {
    const value = values[index];
    if (value === undefined || seen.has(value)) {
      continue;
    }
    seen.add(value);
    out.push(value);
    if (out.length >= HISTORY_CAP) {
      break;
    }
  }
  return out.toReversed();
};

export interface PlanStateUpdate {
  roundNumber: number;
  partnerPairs?: string[];
  opponentPairs?: string[];
  /** Ids that played this round (counted once each). */
  playedIds?: string[];
  byes?: Pick<GeneratedBye, "userId" | "teamId">[];
}

const countPlayed = (playedByRound: Record<number, string[]>) => {
  const counters: Record<string, number> = {};
  for (const ids of Object.values(playedByRound)) {
    for (const id of ids) {
      counters[id] = (counters[id] ?? 0) + 1;
    }
  }
  return counters;
};

const keepRoundsBefore = <T>(
  byRound: Record<number, T> | undefined,
  roundNumber: number
): Record<number, T> => {
  const kept: Record<number, T> = {};
  for (const [key, value] of Object.entries(byRound ?? {})) {
    if (Number(key) < roundNumber) {
      kept[Number(key)] = value;
    }
  }
  return kept;
};

/**
 * Drops what rounds `roundNumber` and later recorded, so a voided round can
 * be regenerated from the stored state. Partner and opponent history is
 * kept: it only steers later rounds away from pairs that were already
 * drawn.
 */
export const rewindPlanState = (
  state: SessionPlanState,
  roundNumber: number
): SessionPlanState => {
  const playedByRound = keepRoundsBefore(state.playedByRound, roundNumber);
  return {
    ...state,
    byesByRound: keepRoundsBefore(state.byesByRound, roundNumber),
    playedByRound,
    roundCounters: countPlayed(playedByRound),
  };
};

/**
 * Folds one generated round into the plan state. Pure: returns a new object.
 * The round's played and bye lists replace any earlier entry for the same
 * round, so merging a round twice doesn't double-count it.
 */
export const mergePlanState = (
  previous: SessionPlanState,
  update: PlanStateUpdate
): SessionPlanState => {
  const playedByRound = {
    ...previous.playedByRound,
    [update.roundNumber]: [...new Set(update.playedIds)],
  };
  const byeIds = [
    ...new Set((update.byes ?? []).map((bye) => bye.teamId ?? bye.userId)),
  ];
  const next: SessionPlanState = {
    ...previous,
    byesByRound: { ...previous.byesByRound, [update.roundNumber]: byeIds },
    opponentHistory: dedupeCapped([
      ...(previous.opponentHistory ?? []),
      ...(update.opponentPairs ?? []),
    ]),
    partnerHistory: dedupeCapped([
      ...(previous.partnerHistory ?? []),
      ...(update.partnerPairs ?? []),
    ]),
    playedByRound,
    roundCounters: countPlayed(playedByRound),
  };
  return next;
};

/** How many byes each id has had so far this session. */
export const byeCounts = (state: SessionPlanState | null) => {
  const counts = new Map<string, number>();
  for (const ids of Object.values(state?.byesByRound ?? {})) {
    for (const id of ids) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
};

const TIME_PATTERN = /^(?<hours>[01]\d|2[0-3]):(?<minutes>[0-5]\d)$/u;

/**
 * Weekly session dates for a season. The schedule runs on the wall clock of
 * `timeZone` (an IANA zone; null/undefined falls back to UTC) so weekly
 * sessions keep their local time across DST transitions. Skipped dates
 * (holidays) push the schedule a week later and don't count toward `count`.
 */
export const generateSessionTimestamps = (args: {
  startAt: Date;
  count: number;
  /** 0 = Sunday. Defaults to the start date's weekday. */
  dayOfWeek?: number;
  /** "HH:MM" in the league's time zone. Defaults to the start time. */
  startTime?: string;
  /** "YYYY-MM-DD" local dates to skip. */
  skipDates?: string[];
  /** IANA time zone; null/undefined falls back to UTC. */
  timeZone?: null | string;
}): Date[] => {
  const count = Math.max(0, Math.floor(args.count));
  if (count === 0) {
    return [];
  }
  const timeZone = resolveTimeZone(args.timeZone);
  const startMs = args.startAt.getTime();
  const startParts = getZonedDateTimeParts(startMs, timeZone);
  const time = args.startTime ? TIME_PATTERN.exec(args.startTime) : null;
  const hour = time ? Number(time.groups?.hours) : startParts.hour;
  const minute = time ? Number(time.groups?.minutes) : startParts.minute;
  // When no explicit time is provided, keep the start instant's sub-minute
  // precision; explicit "HH:MM" starts at :00.000 local time.
  const second = time ? 0 : startParts.second;
  const millisecond = time ? 0 : args.startAt.getUTCMilliseconds();

  // Civil date math in UTC keeps calendar weekdays host-independent.
  const civil = new Date(
    Date.UTC(startParts.year, startParts.month - 1, startParts.day)
  );
  if (args.dayOfWeek !== undefined) {
    const shift =
      (((args.dayOfWeek - civil.getUTCDay()) % WEEK_DAYS) + WEEK_DAYS) %
      WEEK_DAYS;
    civil.setUTCDate(civil.getUTCDate() + shift);
  }
  const skip = new Set(args.skipDates);
  const dates: Date[] = [];
  for (
    let week = 0;
    dates.length < count && week < MAX_SCHEDULE_ITERATIONS;
    week += 1
  ) {
    const day = new Date(civil);
    day.setUTCDate(day.getUTCDate() + week * WEEK_DAYS);
    const utcMs = zonedWallClockToUtcMs(
      {
        day: day.getUTCDate(),
        hour,
        millisecond,
        minute,
        month: day.getUTCMonth() + 1,
        second,
        year: day.getUTCFullYear(),
      },
      timeZone
    );
    if (!skip.has(formatZonedDateKey(utcMs, timeZone))) {
      dates.push(new Date(utcMs));
    }
  }
  return dates;
};

/** Next 1-based session number. */
export const nextSessionNumber = (existing: { sessionNumber: number }[]) => {
  let max = 0;
  for (const session of existing) {
    max = Math.max(max, session.sessionNumber);
  }
  return max + 1;
};
