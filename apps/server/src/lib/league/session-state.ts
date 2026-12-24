import type { GeneratedBye, SessionPlanState } from "./types";

/** Keeps plan state small enough to store as JSON on the session row. */
export const HISTORY_CAP = 200;

const DAY_MS = 24 * 60 * 60 * 1000;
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

/**
 * Folds one generated round into the plan state. Pure: returns a new object.
 * Regenerating the same round replaces that round's bye list, so it is safe
 * to call again after a void-and-regenerate.
 */
export const mergePlanState = (
  previous: SessionPlanState,
  update: PlanStateUpdate
): SessionPlanState => {
  const roundCounters = { ...previous.roundCounters };
  for (const id of new Set(update.playedIds)) {
    roundCounters[id] = (roundCounters[id] ?? 0) + 1;
  }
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
    roundCounters,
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

const toDateKey = (date: Date) => date.toISOString().slice(0, 10);

const TIME_PATTERN = /^(?<hours>\d{2}):(?<minutes>\d{2})$/u;

/**
 * Weekly session dates for a season. Dates are handled in UTC so the result
 * is the same on every machine; the caller converts from the venue zone.
 * Skipped dates (holidays) push the schedule a week later and don't count
 * toward `count`.
 */
export const generateSessionTimestamps = (args: {
  startAt: Date;
  count: number;
  /** 0 = Sunday. Defaults to the start date's weekday. */
  dayOfWeek?: number;
  /** "HH:MM" (UTC). Defaults to the start time. */
  startTime?: string;
  /** "YYYY-MM-DD" dates to skip. */
  skipDates?: string[];
}): Date[] => {
  const count = Math.max(0, Math.floor(args.count));
  const first = new Date(args.startAt);
  const time = args.startTime ? TIME_PATTERN.exec(args.startTime) : null;
  if (time) {
    first.setUTCHours(
      Number(time.groups?.hours),
      Number(time.groups?.minutes),
      0,
      0
    );
  }
  if (args.dayOfWeek !== undefined) {
    const shift =
      (((args.dayOfWeek - first.getUTCDay()) % WEEK_DAYS) + WEEK_DAYS) %
      WEEK_DAYS;
    first.setTime(first.getTime() + shift * DAY_MS);
  }
  const skip = new Set(args.skipDates);
  const dates: Date[] = [];
  for (
    let week = 0;
    dates.length < count && week < MAX_SCHEDULE_ITERATIONS;
    week += 1
  ) {
    const date = new Date(first.getTime() + week * WEEK_DAYS * DAY_MS);
    if (!skip.has(toDateKey(date))) {
      dates.push(date);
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
