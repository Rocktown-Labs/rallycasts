import { LeagueApiError } from "@/lib/hooks/use-leagues";
import { formatTimeOfDay } from "@/lib/time-format";

/**
 * Pure helpers for the organizer roster, schedule and check-in screens
 * (2A-09/2A-10). Times are always shown in the league's own time zone, not
 * the browser's, so an organizer travelling still sees "Tuesday 6:30 PM".
 */

export const DEFAULT_TIME_ZONE = "UTC";
/** Prefill when a league has no regular start time yet. */
export const DEFAULT_SESSION_TIME = "18:30";

const formatterCache = new Map<string, Intl.DateTimeFormat>();

/** Building a formatter is the slow part, so reuse one per zone + options. */
const formatter = (timeZone: string, options: Intl.DateTimeFormatOptions) => {
  const key = `${timeZone}|${JSON.stringify(options)}`;
  const cached = formatterCache.get(key);
  if (cached) {
    return cached;
  }
  const created = new Intl.DateTimeFormat("en-US", { ...options, timeZone });
  formatterCache.set(key, created);
  return created;
};

export const resolveTimeZone = (timeZone: string | null | undefined) => {
  if (!timeZone) {
    return DEFAULT_TIME_ZONE;
  }
  try {
    return formatter(timeZone, {}).resolvedOptions().timeZone;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
};

const zonedParts = (date: Date, timeZone: string) => {
  const parts = formatter(timeZone, {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    second: "2-digit",
    year: "numeric",
  }).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
    month: read("month"),
    second: read("second"),
    year: read("year"),
  };
};

/** Offset of `timeZone` from UTC at `instant`, in milliseconds. */
const zoneOffsetMs = (instant: Date, timeZone: string) => {
  const p = zonedParts(instant, timeZone);
  const asUtc = Date.UTC(
    p.year,
    p.month - 1,
    p.day,
    p.hour,
    p.minute,
    p.second
  );
  return asUtc - (instant.getTime() - instant.getMilliseconds());
};

const DATE_RE = /^(?<y>\d{4})-(?<m>\d{2})-(?<d>\d{2})$/u;
const TIME_RE = /^(?<hh>\d{2}):(?<mm>\d{2})$/u;

/** True only for calendar dates that exist ("2027-02-30" is false). */
export const isRealDateKey = (value: string) => {
  const match = DATE_RE.exec(value)?.groups;
  if (!match) {
    return false;
  }
  const stamp = Date.UTC(Number(match.y), Number(match.m) - 1, Number(match.d));
  return new Date(stamp).toISOString().slice(0, 10) === value;
};

/**
 * "2027-01-12" + "18:30" in "America/New_York" → "2027-01-12T23:30:00.000Z".
 * Returns null for malformed input. Uses a two-pass offset lookup so dates
 * on either side of a daylight-saving switch land on the right wall time.
 */
export const zonedDateTimeToIso = (
  date: string,
  time: string,
  timeZone: string | null | undefined
) => {
  const dateMatch = DATE_RE.exec(date)?.groups;
  const timeMatch = TIME_RE.exec(time)?.groups;
  if (!(dateMatch && timeMatch && isRealDateKey(date))) {
    return null;
  }
  const hours = Number(timeMatch.hh);
  const minutes = Number(timeMatch.mm);
  if (hours > 23 || minutes > 59) {
    return null;
  }
  const zone = resolveTimeZone(timeZone);
  const wallClock = Date.UTC(
    Number(dateMatch.y),
    Number(dateMatch.m) - 1,
    Number(dateMatch.d),
    hours,
    minutes
  );
  const firstGuess = wallClock - zoneOffsetMs(new Date(wallClock), zone);
  const settled = wallClock - zoneOffsetMs(new Date(firstGuess), zone);
  return new Date(settled).toISOString();
};

/**
 * A `datetime-local` value ("2027-01-12T18:30") read as wall time in the
 * league zone, as epoch ms. Null when empty or malformed.
 */
export const zonedInputToEpoch = (
  value: string,
  timeZone: string | null | undefined
) => {
  const [date = "", time = ""] = value.split("T");
  const iso = zonedDateTimeToIso(date, time.slice(0, 5), timeZone);
  return iso ? new Date(iso).getTime() : null;
};

const pad = (value: number) => String(value).padStart(2, "0");

/** The calendar date of `iso` in the league zone, as "YYYY-MM-DD". */
export const zonedDateKey = (
  iso: string,
  timeZone: string | null | undefined
) => {
  const p = zonedParts(new Date(iso), resolveTimeZone(timeZone));
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
};

/** The wall-clock time of `iso` in the league zone, as "HH:MM". */
export const zonedTimeKey = (
  iso: string,
  timeZone: string | null | undefined
) => {
  const p = zonedParts(new Date(iso), resolveTimeZone(timeZone));
  return `${pad(p.hour)}:${pad(p.minute)}`;
};

/** "Tue, Jan 12 · 6:30 PM" in the league's zone. */
export const formatSessionWhen = (
  iso: string,
  timeZone: string | null | undefined
) => {
  const zone = resolveTimeZone(timeZone);
  const date = new Date(iso);
  const day = formatter(zone, {
    day: "numeric",
    month: "short",
    weekday: "short",
  }).format(date);
  const time = formatTimeOfDay(date, { timeZone: zone });
  return `${day} · ${time}`;
};

/** "January 2027" in the league's zone, for grouping the schedule. */
export const formatSessionMonth = (
  iso: string,
  timeZone: string | null | undefined
) =>
  formatter(resolveTimeZone(timeZone), {
    month: "long",
    year: "numeric",
  }).format(new Date(iso));

/** Groups already-sorted sessions by league-local month, keeping order. */
export const groupSessionsByMonth = <T extends { scheduledAt: string }>(
  sessions: readonly T[],
  timeZone: string | null | undefined
) => {
  const groups: { label: string; sessions: T[] }[] = [];
  for (const session of sessions) {
    const label = formatSessionMonth(session.scheduledAt, timeZone);
    const last = groups.at(-1);
    if (last?.label === label) {
      last.sessions.push(session);
    } else {
      groups.push({ label, sessions: [session] });
    }
  }
  return groups;
};

/**
 * Short zone name for labels, e.g. "EST" or "GMT+1". Pass the date being
 * shown so a summer schedule viewed in winter still says "CDT".
 */
export const shortZoneName = (
  timeZone: string | null | undefined,
  reference: Date = new Date()
) => {
  const zone = resolveTimeZone(timeZone);
  const part = formatter(zone, { timeZoneName: "short" })
    .formatToParts(reference)
    .find((item) => item.type === "timeZoneName");
  return part?.value ?? zone;
};

/** Splits a free-text list of dates ("2027-02-16, 2027-03-02") into keys. */
export const parseSkipDates = (value: string) => {
  const dates = value
    .split(/[\s,]+/u)
    .map((item) => item.trim())
    .filter(Boolean);
  const unique = [...new Set(dates)];
  return {
    dates: unique.filter((item) => isRealDateKey(item)),
    invalid: unique.filter((item) => !isRealDateKey(item)),
  };
};

export type SessionStatus =
  | "active"
  | "cancelled"
  | "check_in"
  | "completed"
  | "scheduled";

export const SESSION_STATUS_LABELS: Record<SessionStatus, string> = {
  active: "In progress",
  cancelled: "Cancelled",
  check_in: "Check-in open",
  completed: "Completed",
  scheduled: "Scheduled",
};

export const sessionStatusLabel = (status: string) =>
  SESSION_STATUS_LABELS[status as SessionStatus] ?? status;

/** Which row actions an organizer gets for a session in each state. */
export const sessionActions = (status: string) => ({
  canCancel: status === "scheduled" || status === "check_in",
  canDelete: status === "scheduled",
  canEdit: status === "scheduled" || status === "check_in",
  canEnd: status === "active",
  canOpenCheckIn: status === "scheduled",
  canStart: status === "scheduled" || status === "check_in",
});

/** The session the check-in desk should open by default. */
export const pickDeskSession = <
  T extends { id: string; scheduledAt: string; status: string },
>(
  sessions: readonly T[]
) =>
  sessions.find((session) => session.status === "active") ??
  sessions.find((session) => session.status === "check_in") ??
  sessions.find((session) => session.status === "scheduled") ??
  null;

const ERROR_COPY: Record<string, string> = {
  ALREADY_ON_ROSTER: "That person is already on the roster.",
  ALREADY_ON_TEAM: "That player is already on a team.",
  ALREADY_PAID: "Your entry is already paid.",
  ALREADY_SCORED: "This match already has a score. Refresh to see it.",
  CANNOT_DISPUTE_OWN_SCORE: "You can't dispute a score your side entered.",
  CAPACITY_REACHED: "The league is full. Raise the limit in Settings first.",
  CASTING_JOB_NOT_FOUND: "We couldn't find that cast.",
  CASTING_JOB_NOT_OWNED: "You can only attach a cast you booked or filmed.",
  CHECK_IN_NOT_FOUND: "That player hasn't checked in yet.",
  CHECK_IN_NOT_OPEN: "Check-in isn't open yet.",
  CHECK_IN_TOKEN_EXPIRED:
    "This check-in link is invalid or has expired. Ask your organizer for the current QR code.",
  CHECK_IN_TOKEN_INVALID:
    "This check-in link is invalid or has expired. Ask your organizer for the current QR code.",
  DISPUTE_WINDOW_CLOSED: "The 48-hour window to dispute this score has closed.",
  DIVISION_MISMATCH: "That division doesn't match this session.",
  DIVISION_REQUIRED: "Pick a division for the playoff bracket.",
  INVALID_STATUS_TRANSITION: "That change isn't allowed for this session now.",
  LEAGUE_LOCKED: "This league can't change right now.",
  LEAGUE_NOT_ACTIVE: "This league isn't active yet.",
  LEAGUE_NOT_AUTONOMOUS: "Only hands-off park leagues work this way.",
  LEAGUE_POST_NOT_FOUND:
    "That announcement was already removed. Refresh the page.",
  MATCHUP_COMPLETED:
    "This match is already final. Void it instead to keep the history.",
  MATCHUP_DISPUTED:
    "This score is under dispute. The organizer needs to settle it.",
  MATCHUP_NOT_DISPUTABLE: "This match can't be disputed.",
  MATCHUP_NOT_FOUND: "That match no longer exists. Refresh the page.",
  MATCHUP_NOT_SCHEDULABLE: "This match can't be rescheduled now.",
  MATCHUP_VOID: "This match was voided.",
  MODE_LOCKED: "Hands-off mode can't change after recruiting ends.",
  NOT_A_LADDER: "Only ladder leagues have steps.",
  NOT_ENOUGH_CHECKED_IN: "Not enough players are checked in for a round yet.",
  NOT_ENOUGH_ELIGIBLE:
    "Not enough eligible players for that bracket. Lower the size or include ineligible players.",
  NOT_ON_ROSTER:
    "Your account isn't on this league's roster yet — talk to the organizer or use the join link.",
  NO_COMPLETED_POOL_SESSION:
    "Finish a pool play night first. Playoffs seed from the latest completed pools.",
  PAYMENTS_NOT_READY:
    "This club can't take payments yet. Ask the organizer to finish Stripe setup.",
  PAYMENT_NOT_REQUIRED: "This league is free to join.",
  PER_POOL_INVALID: "Pick 1 to 8 qualifiers per pool.",
  PLAYOFF_ALREADY_SEEDED: "Playoffs are already seeded for this league.",
  PLAYOFF_EVENT_LOCKED:
    "The playoff bracket has started, so it can't be re-seeded.",
  POST_NOT_EDITABLE:
    "Automatic posts can't be edited. Delete it and post a new one instead.",
  POST_TYPE_NOT_ALLOWED: "Only announcements can be posted here.",
  QUALIFIER_MODE_NOT_SUPPORTED:
    "Top per pool only works for pool play leagues.",
  ROSTER_MEMBER_NOT_FOUND: "That player is no longer on the roster.",
  ROUNDS_EXHAUSTED: "Every round for tonight has been played.",
  ROUND_ALREADY_GENERATED:
    "That round is already set. Use Replace round to redo it.",
  ROUND_EMPTY: "This round has no matches yet.",
  ROUND_HAS_COMPLETED_MATCHES:
    "This round already has final scores, so it can't be replaced.",
  ROUND_HAS_PENDING_MATCHUPS: "Some matches in this round still need scores.",
  ROUND_OUT_OF_ORDER: "Finish the current round before starting the next.",
  SCHEDULE_OUT_OF_WINDOW: "Pick a time inside this week's match window.",
  SESSION_HAS_COMPLETED_MATCHES:
    "This session already has finished matches, so it can't be changed.",
  SESSION_HAS_PENDING_MATCHUPS:
    "Some matches still need scores. End anyway to close them out.",
  SESSION_NOT_ACTIVE: "This session is closed.",
  SESSION_NOT_FOUND: "That session no longer exists.",
  SINGLES_NO_TEAMS: "Singles leagues don't use teams.",
  STANDING_NOT_FOUND: "That player isn't in the standings yet.",
  STRIPE_NOT_CONFIGURED: "Payments are offline right now. Try again later.",
  TEAM_FULL: "That team already has two starters.",
  TEAM_HAS_COMPLETED_MATCHES:
    "This team has played matches and can't be deleted. Make it inactive instead.",
  TEAM_INACTIVE: "That team is inactive. Reactivate it first.",
  TEAM_NOT_FOUND: "That team no longer exists.",
  TOO_MANY_QUALIFIERS:
    "That makes more than 64 qualifiers. Lower the number per pool.",
  USER_NOT_FOUND: "We couldn't find a RallyCasts account with that username.",
  VENUE_REQUIRED: "Pick a venue before publishing the bracket.",
  VIDEO_NOT_AVAILABLE: "That video isn't available.",
  VIDEO_NOT_OWNED: "You can only attach your own video.",
  VIDEO_WINDOW_CLOSED:
    "Video can only be added until 7 days after the due date.",
  WEEK_ALREADY_SCORED: "You already have a score this week, so you can't skip.",
  WEEK_CLOSED: "This week is closed.",
  WEEK_NOT_OPEN: "You can skip once the week opens.",
  WEEK_NOT_SKIPPED:
    "Your opponent skipped this week, so there's nothing to undo.",
  WEEK_NOT_UNDOABLE: "This skip can't be undone anymore.",
};

/** Friendly copy for an API failure; falls back to the server message. */
export const leagueOpsErrorMessage = (
  error: unknown,
  fallback = "Something went wrong. Try again."
) => {
  if (error instanceof LeagueApiError) {
    if (error.code && ERROR_COPY[error.code]) {
      return ERROR_COPY[error.code];
    }
    if (error.status === 403) {
      return "Only club owners and admins can manage this league.";
    }
    return error.message || fallback;
  }
  return fallback;
};

export const isLeagueApiCode = (error: unknown, code: string) =>
  error instanceof LeagueApiError && error.code === code;

/** "@jane" style handle; strips a leading @ the organizer may type. */
export const normalizeUsername = (value: string) =>
  value.trim().replace(/^@+/u, "");

/** Parses a 0–8 skill rating; "" → null, invalid → NaN. */
export const parseRating = (value: string): number | null => {
  const trimmed = value.trim();
  if (trimmed === "") {
    return null;
  }
  if (!/^\d(?:\.\d{1,2})?$/u.test(trimmed)) {
    return Number.NaN;
  }
  const parsed = Number(trimmed);
  return parsed >= 0 && parsed <= 8 ? parsed : Number.NaN;
};

export const isInvalidRating = (rating: number | null) =>
  rating !== null && Number.isNaN(rating);
