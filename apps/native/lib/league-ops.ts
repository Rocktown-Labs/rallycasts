import { ApiError } from "@/lib/api";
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
  CAPACITY_REACHED: "The league is full. Raise the limit in Settings first.",
  CHECK_IN_NOT_FOUND: "That player hasn't checked in yet.",
  CHECK_IN_NOT_OPEN: "Check-in isn't open yet.",
  CHECK_IN_TOKEN_EXPIRED:
    "This check-in link is invalid or has expired. Ask your organizer for the current QR code.",
  CHECK_IN_TOKEN_INVALID:
    "This check-in link is invalid or has expired. Ask your organizer for the current QR code.",
  INVALID_STATUS_TRANSITION: "That change isn't allowed for this session now.",
  NOT_ON_ROSTER:
    "Your account isn't on this league's roster yet. Talk to the organizer or use the join link.",
  ROSTER_MEMBER_NOT_FOUND: "That player is no longer on the roster.",
  SESSION_HAS_COMPLETED_MATCHES:
    "This session already has finished matches, so it can't be changed.",
  SESSION_HAS_PENDING_MATCHUPS:
    "Some matches still need scores. End anyway to close them out.",
  SESSION_NOT_ACTIVE: "This session is closed.",
  SESSION_NOT_FOUND: "That session no longer exists.",
  SINGLES_NO_TEAMS: "Singles leagues don't use teams.",
  TEAM_FULL: "That team already has two starters.",
  TEAM_HAS_COMPLETED_MATCHES:
    "This team has played matches and can't be deleted. Make it inactive instead.",
  TEAM_INACTIVE: "That team is inactive. Reactivate it first.",
  TEAM_NOT_FOUND: "That team no longer exists.",
  USER_NOT_FOUND: "We couldn't find a RallyCasts account with that username.",
};

/** Friendly copy for an API failure; falls back to the server message. */
export const leagueOpsErrorMessage = (
  error: unknown,
  fallback = "Something went wrong. Try again."
) => {
  if (error instanceof ApiError) {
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
  error instanceof ApiError && error.code === code;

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

export interface RosterAddForm {
  divisionId: string;
  partner: string;
  rating: string;
  username: string;
}

export interface AddRosterBody {
  divisionId: string | null;
  partnerUsername?: string;
  rating: number | null;
  username: string;
}

/** Body for POST /roster. A pair also sends the partner's username. */
export const buildAddRosterBody = (
  mode: "pair" | "single",
  form: RosterAddForm
): AddRosterBody | string => {
  const username = normalizeUsername(form.username);
  if (!username) {
    return "Enter the player's username.";
  }
  const rating = parseRating(form.rating);
  if (isInvalidRating(rating)) {
    return "Rating must be a number from 0 to 8.";
  }
  const body: AddRosterBody = {
    divisionId: form.divisionId || null,
    rating,
    username,
  };
  if (mode === "pair") {
    const partnerUsername = normalizeUsername(form.partner);
    if (!partnerUsername) {
      return "Enter the partner's username.";
    }
    if (partnerUsername.toLowerCase() === username.toLowerCase()) {
      return "A player can't partner with themselves.";
    }
    return { ...body, partnerUsername };
  }
  return body;
};

export interface DivisionForm {
  name: string;
  skillMax: string;
  skillMin: string;
  sortOrder: number;
}

export const buildDivisionBody = (form: DivisionForm) => {
  const name = form.name.trim();
  if (!name) {
    return "Give the division a name.";
  }
  const skillMin = parseRating(form.skillMin);
  const skillMax = parseRating(form.skillMax);
  if (isInvalidRating(skillMin) || isInvalidRating(skillMax)) {
    return "Skill levels must be numbers from 0 to 8.";
  }
  if (skillMin !== null && skillMax !== null && skillMin > skillMax) {
    return "The lowest skill level can't be above the highest.";
  }
  return { name, skillMax, skillMin, sortOrder: form.sortOrder };
};

export interface GenerateForm {
  count: string;
  dayOfWeek: number;
  firstDate: string;
  skipDates: string;
  startTime: string;
}

export interface GenerateBody {
  count: number;
  dayOfWeek: number;
  skipDates?: string[];
  startAt: string;
  startTime: string;
}

/**
 * Body for POST /sessions/generate. The server moves startAt forward to the
 * chosen weekday, so we anchor it at noon on the first date in league time.
 */
export const buildGenerateBody = (
  form: GenerateForm,
  timeZone: string | null | undefined,
  now = new Date()
): GenerateBody | string => {
  const count = Number(form.count);
  if (!Number.isInteger(count) || count < 1 || count > 90) {
    return "Pick between 1 and 90 sessions.";
  }
  const startAt = zonedDateTimeToIso(form.firstDate, "12:00", timeZone);
  if (!startAt) {
    return "Pick the first date.";
  }
  if (form.firstDate < zonedDateKey(now.toISOString(), timeZone)) {
    return "Pick a first date from today on.";
  }
  if (!/^\d{2}:\d{2}$/u.test(form.startTime)) {
    return "Pick a start time.";
  }
  const { dates, invalid } = parseSkipDates(form.skipDates);
  if (invalid.length > 0) {
    return `Skip dates must look like 2027-02-16 (check ${invalid.join(", ")}).`;
  }
  return {
    count,
    dayOfWeek: form.dayOfWeek,
    startAt,
    startTime: form.startTime,
    ...(dates.length > 0 ? { skipDates: dates } : {}),
  };
};

/** The first date on or after today (league time) that falls on `dayOfWeek`. */
export const nextWeekdayKey = (
  now: Date,
  dayOfWeek: number,
  timeZone: string | null | undefined
) => {
  const today = zonedDateKey(now.toISOString(), timeZone);
  const civil = new Date(`${today}T00:00:00.000Z`);
  const shift = (dayOfWeek - civil.getUTCDay() + 7) % 7;
  civil.setUTCDate(civil.getUTCDate() + shift);
  return civil.toISOString().slice(0, 10);
};

export interface SessionForm {
  date: string;
  time: string;
  title: string;
}

/** Body for POST /sessions (one session) in the league's zone. */
export const buildSessionBody = (
  values: SessionForm,
  timeZone: string | null | undefined
) => {
  const scheduledAt = zonedDateTimeToIso(values.date, values.time, timeZone);
  if (!scheduledAt) {
    return "Pick a date and start time.";
  }
  const title = values.title.trim();
  return { scheduledAt, title: title || null };
};

export interface StepDeltaInfo {
  direction: "down" | "held" | "top" | "up";
  text: string;
}

export const formatStepDelta = (args: {
  ladderStep: number | null;
  previousStep: number | null;
  stepDelta: number | null;
}): StepDeltaInfo | null => {
  if (args.ladderStep === null) {
    return null;
  }
  if (args.previousStep === null || args.stepDelta === null) {
    if (args.ladderStep === 1) {
      return { direction: "top", text: "Step 1 · Top" };
    }
    return { direction: "held", text: `Step ${args.ladderStep}` };
  }
  if (args.stepDelta > 0) {
    return {
      direction: "up",
      text: `Step ${args.previousStep} → Step ${args.ladderStep} (+${args.stepDelta})`,
    };
  }
  if (args.stepDelta < 0) {
    return {
      direction: "down",
      text: `Step ${args.previousStep} → Step ${args.ladderStep} (${args.stepDelta})`,
    };
  }
  if (args.ladderStep === 1) {
    return { direction: "top", text: "Step 1 · Top" };
  }
  return { direction: "held", text: `Step ${args.ladderStep} (held)` };
};

export interface ScoreRules {
  bestOf: 1 | 3 | 5;
  pointTarget: number;
  winBy: number;
}

export const MAX_GAME_SCORE = 99;

export const sideDisplay = (
  side: { label: string | null; players: { displayName: string }[] },
  fallback: string
) =>
  side.label || side.players.map((p) => p.displayName).join(" / ") || fallback;

export const validateGameScore = (
  a: number,
  b: number,
  rules: Pick<ScoreRules, "pointTarget" | "winBy">
): { reason?: string; valid: boolean; winner?: "a" | "b" } => {
  if (
    !Number.isInteger(a) ||
    !Number.isInteger(b) ||
    a < 0 ||
    b < 0 ||
    a > MAX_GAME_SCORE ||
    b > MAX_GAME_SCORE
  ) {
    return {
      reason: `Scores must be whole numbers between 0 and ${MAX_GAME_SCORE}.`,
      valid: false,
    };
  }
  if (a === b) {
    return { reason: "Games cannot end in a tie.", valid: false };
  }
  const high = Math.max(a, b);
  const low = Math.min(a, b);
  if (high < rules.pointTarget) {
    return {
      reason: `Winner must reach at least ${rules.pointTarget}.`,
      valid: false,
    };
  }
  if (high - low < rules.winBy) {
    return {
      reason: `Must win by ${rules.winBy} (e.g. ${high}-${high - rules.winBy}).`,
      valid: false,
    };
  }
  // A deuce game ends immediately when a side leads by `winBy` (when winBy >= 2).
  if (
    high > rules.pointTarget &&
    (rules.winBy < 2 || high - low !== rules.winBy)
  ) {
    return {
      reason: `Deuce games finish as soon as a side leads by ${rules.winBy}.`,
      valid: false,
    };
  }
  return { valid: true, winner: a > b ? "a" : "b" };
};

export const validateMatchGames = (
  games: { a: number; b: number }[],
  rules: ScoreRules
): { message: string | null; valid: boolean } => {
  const winsNeeded = Math.ceil(rules.bestOf / 2);
  if (games.length < winsNeeded) {
    return { message: `Enter at least ${winsNeeded} game(s).`, valid: false };
  }
  if (games.length > rules.bestOf) {
    return { message: `Best of ${rules.bestOf} allows at most ${rules.bestOf} games.`, valid: false };
  }
  let winsA = 0;
  let winsB = 0;
  for (let i = 0; i < games.length; i += 1) {
    const game = games[i];
    if (!game) {
      return { message: `Game ${i + 1} is missing.`, valid: false };
    }
    if (winsA >= winsNeeded || winsB >= winsNeeded) {
      return { message: `Remove extra games after the match is clinched.`, valid: false };
    }
    const check = validateGameScore(game.a, game.b, rules);
    if (!check.valid) {
      return { message: `Game ${i + 1}: ${check.reason}`, valid: false };
    }
    if (check.winner === "a") {
      winsA += 1;
    } else {
      winsB += 1;
    }
  }
  if (winsA < winsNeeded && winsB < winsNeeded) {
    return { message: `One side needs ${winsNeeded} game wins to finish.`, valid: false };
  }
  return { message: null, valid: true };
};

export const formatDueCountdown = (dueAtIso: string | null, nowMs = Date.now()): string | null => {
  if (!dueAtIso) {
    return null;
  }
  const dueMs = Date.parse(dueAtIso);
  if (!Number.isFinite(dueMs)) {
    return null;
  }
  const diffMs = dueMs - nowMs;
  if (diffMs < 0) {
    return "Overdue";
  }
  const hours = Math.floor(diffMs / 3_600_000);
  if (hours < 24) {
    return hours < 1 ? "Due in <1h" : `Due in ${hours}h`;
  }
  const days = Math.ceil(diffMs / 86_400_000);
  return days === 1 ? "Due tomorrow" : `Due in ${days}d`;
};
