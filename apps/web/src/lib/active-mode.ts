/**
 * Active Mode: when a player is inside a RallyCasts park's geofence the app
 * shows a small bar above the tab bar with quick actions for that park, or
 * for the tournament / league night happening there.
 *
 * Pure helpers, kept in step with apps/native/lib/active-mode.ts.
 */

export type ActiveEventPhase = "upcoming" | "check_in" | "live";

export interface ActiveModePlayer {
  enteredAt: string;
  /** Friends are always named; others only while they look for a game. */
  friend: boolean;
  id: string;
  image: string | null;
  lookingFor: MatchMode | null;
  name: string;
  username: string | null;
}

export type MatchMode = "doubles" | "singles";

/**
 * Where the player stands in the tournament at this park. The sheet picks
 * its main card and one primary button from this value.
 */
export type TournamentState =
  | "spectating"
  | "waitlisted"
  | "registered"
  | "check_in_open"
  | "checked_in"
  | "match_ready"
  | "playing"
  | "score_sent"
  | "confirm_score"
  | "score_disputed"
  | "between_matches"
  | "eliminated"
  | "finished";

export type Side = "one" | "two";

export interface ActiveModeScore {
  playerOne: number;
  playerTwo: number;
}

export interface ActiveModeNextMatch {
  courtLabel: string | null;
  id: string;
  opponentLabel: string | null;
  opponentUserId: string | null;
  pendingScore: {
    byViewer: boolean;
    playerOneScore: number;
    playerTwoScore: number;
    status: string;
    winnerUserId: string;
  } | null;
  playerOneUserId: string | null;
  playerTwoUserId: string | null;
  round: number;
  scheduledAt: string | null;
  status: string;
  viewerSide: Side;
}

export interface ActiveModeScheduleRow {
  courtLabel: string | null;
  id: string;
  opponentLabel: string | null;
  round: number;
  scheduledAt: string | null;
  score: ActiveModeScore | null;
  status: string;
  viewerSide: Side;
  won: boolean | null;
}

export interface ActiveModeCourt {
  courtLabel: string;
  matchId: string;
  mine: boolean;
  round: number;
  sideOne: string;
  sideTwo: string;
  status: string;
}

export interface ActiveModeStanding {
  losses: number;
  name: string;
  rank: number;
  userId: string;
  wins: number;
}

export interface ActiveModeEvent {
  bracketType: string;
  checkInOpensAt: string;
  courts: ActiveModeCourt[];
  endsAt: string | null;
  eventType: string;
  id: string;
  lastResult: {
    opponentLabel: string | null;
    round: number;
    score: ActiveModeScore | null;
    viewerSide: Side;
    won: boolean;
  } | null;
  name: string;
  nextMatch: ActiveModeNextMatch | null;
  phase: ActiveEventPhase;
  schedule: ActiveModeScheduleRow[];
  standings: ActiveModeStanding[];
  startsAt: string;
  status: string;
  viewer: {
    checkedIn: boolean;
    rank: number | null;
    record: { losses: number; wins: number };
    registered: boolean;
    state: TournamentState;
    waitlisted: boolean;
  };
}

export interface ActiveModeLeague {
  id: string;
  joinCode: string | null;
  name: string;
  scheduledAt: string;
  sessionId: string;
  sessionNumber: number;
  status: string;
}

export interface ActiveModePlace {
  /** 0-100 per hour of today's weekday, from anonymous past check-ins. */
  busyByHour: number[];
  leagues: {
    dayOfWeek: number | null;
    entryFeeCents: number;
    id: string;
    joined: boolean;
    matchupType: string;
    name: string;
    startTime: string | null;
    status: string;
  }[];
  upcoming: {
    entryFeeCents: number;
    eventType: string;
    id: string;
    name: string;
    startsAt: string;
  }[];
}

export interface ActiveModeCasterJob {
  casterName: string | null;
  id: string;
  paymentStatus: string;
  priceCents: number;
  requestedHours: number;
  startsAt: string;
  status: string;
}

export interface ActiveModeCasterQuote {
  hourlyRateCents: number | null;
  nearbyCount: number;
}

export interface ActiveModeVenue {
  city: string | null;
  courtCount: number | null;
  distanceMeters: number;
  id: string;
  name: string;
  venueType: string;
}

export type ActiveModeResponse =
  | { serverTime: string; venue: null }
  | {
      caster: ActiveModeCasterJob | null;
      casterQuote: ActiveModeCasterQuote;
      event: ActiveModeEvent | null;
      league: ActiveModeLeague | null;
      place: ActiveModePlace;
      playersHere: ActiveModePlayer[];
      playersHereCount: number;
      serverTime: string;
      venue: ActiveModeVenue;
      viewerHere: boolean;
      viewerLookingUntil: string | null;
    };

export type ActiveModeData = Extract<
  ActiveModeResponse,
  { venue: ActiveModeVenue }
>;

export const isInsideVenue = (
  data?: ActiveModeResponse | null
): data is ActiveModeData => Boolean(data?.venue);

const pad = (value: number) => String(value).padStart(2, "0");

/** "1:12:04" for an hour or more, "12:04" under an hour, "0:00" when due. */
export const formatCountdown = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${minutes}:${pad(seconds)}`;
};

/** Hours, minutes and seconds for the big countdown tiles. */
export const countdownParts = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  return {
    hours: pad(Math.floor(total / 3600)),
    minutes: pad(Math.floor((total % 3600) / 60)),
    seconds: pad(total % 60),
  };
};

/**
 * The server clock decides the countdown so a phone with a wrong clock
 * still counts down correctly. `offsetMs` = server time - device time.
 */
export const clockOffsetMs = (serverTime: string, deviceNow: number) => {
  const server = Date.parse(serverTime);
  return Number.isFinite(server) ? server - deviceNow : 0;
};

export const eventKindLabel = (eventType: string) => {
  switch (eventType) {
    case "tournament": {
      return "Tournament";
    }
    case "clinic": {
      return "Clinic";
    }
    case "league": {
      return "League";
    }
    default: {
      return "Open play";
    }
  }
};

/** Phase from the start time, so the bar flips to live without a refetch. */
export const livePhase = (
  event: Pick<ActiveModeEvent, "checkInOpensAt" | "startsAt">,
  now: number
): ActiveEventPhase => {
  if (now >= Date.parse(event.startsAt)) {
    return "live";
  }
  return now >= Date.parse(event.checkInOpensAt) ? "check_in" : "upcoming";
};

const upNextLabel = (event: ActiveModeEvent) => {
  const match = event.nextMatch;
  if (!match) {
    return "Live now";
  }
  return match.courtLabel
    ? `Up next: ${match.courtLabel}`
    : `Round ${match.round} next`;
};

export interface BarText {
  /** Small status dot: green in a park, red once an event is live. */
  dot: "park" | "live";
  subtitle: string;
  title: string;
}

/** One line for the collapsed bar. `now` is already server-corrected. */
export const activeBarText = (data: ActiveModeData, now: number): BarText => {
  const { event, league, venue } = data;
  if (event) {
    const nudge = stateNudge(event);
    if (nudge) {
      return { dot: "live", subtitle: nudge, title: event.name };
    }
    const phase = livePhase(event, now);
    if (phase === "live") {
      return { dot: "live", subtitle: upNextLabel(event), title: event.name };
    }
    return {
      dot: "park",
      subtitle: `starts in ${formatCountdown(Date.parse(event.startsAt) - now)}`,
      title: event.name,
    };
  }
  if (league) {
    if (leagueIsOn(league, now)) {
      return {
        dot: "live",
        subtitle: `Week ${league.sessionNumber} is on`,
        title: league.name,
      };
    }
    const starts = Date.parse(league.scheduledAt);
    return {
      dot: "park",
      subtitle: `Week ${league.sessionNumber} in ${formatCountdown(starts - now)}`,
      title: league.name,
    };
  }
  return {
    dot: "park",
    subtitle: playersHereLabel(data.playersHereCount),
    title: venue.name,
  };
};

const playersHereLabel = (count: number) => {
  if (count === 0) {
    return "No one else here yet";
  }
  return count === 1 ? "1 player here" : `${count} players here`;
};

/** A league night counts as on once it starts or the organizer opens it. */
export const leagueIsOn = (league: ActiveModeLeague, now: number) =>
  league.status === "active" || now >= Date.parse(league.scheduledAt);

/** Small label above the sheet title. */
export const sheetKicker = (data: ActiveModeData) => {
  if (data.event) {
    return eventKindLabel(data.event.eventType);
  }
  return data.league ? "League night" : "You're at";
};

/** Venue line under the sheet title, without repeating the park name. */
export const venueLine = (data: ActiveModeData) => {
  const courts = data.venue.courtCount
    ? `${data.venue.courtCount} courts`
    : null;
  const parkOnly = !(data.event || data.league);
  const parts = parkOnly
    ? [courts, data.venue.city]
    : [data.venue.name, courts];
  return parts.filter(Boolean).join(" · ");
};

/** "Starts 2:30 PM · check-in opens 2:00 PM" once times are formatted. */
export const startsLine = (
  phase: ActiveEventPhase,
  startsLabel: string,
  checkInLabel: string
) => {
  if (phase === "upcoming") {
    return `Starts ${startsLabel} · check-in opens ${checkInLabel}`;
  }
  if (phase === "check_in") {
    return `Starts ${startsLabel} · check-in is open`;
  }
  return `Started ${startsLabel}`;
};

export const registrationLabel = (viewer: ActiveModeEvent["viewer"]) => {
  if (viewer.checkedIn) {
    return "You're checked in";
  }
  if (viewer.waitlisted) {
    return "You're on the waitlist";
  }
  return viewer.registered ? "You're registered" : null;
};

export const EMPTY_PLAYERS_HINT =
  "No one else is here yet. Players show up as they arrive.";

/** Empty players line. Arriving inside the geofence is what counts you. */
export const emptyPlayersHint = (viewerHere: boolean) =>
  viewerHere
    ? "You're the only one here right now. Others see you when they arrive."
    : EMPTY_PLAYERS_HINT;

/** Empty "Here at this park" line, without ignoring the event you're at. */
export const emptyPlaceNote = (atEvent: boolean) =>
  atEvent
    ? "No other leagues or events here yet."
    : "No leagues or events here yet.";

/** "here 25 min" / "here 1 hr" for the players list. */
export const hereFor = (enteredAt: string, now: number) => {
  const minutes = Math.max(
    0,
    Math.round((now - Date.parse(enteredAt)) / 60_000)
  );
  if (minutes < 1) {
    return "just got here";
  }
  if (minutes < 60) {
    return `here ${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  return `here ${hours} hr`;
};

export const initials = (name: string) =>
  name
    .split(/\s+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("") || "?";

/** Local calendar day, so "Hide for today" ends at midnight. */
export const localDayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

export const hiddenStorageKey = (venueId: string) =>
  `active-mode:hidden:${venueId}`;

export const isHiddenToday = (storedDay: string | null, now: Date) =>
  storedDay === localDayKey(now);

/** Challenge start options: soon enough to play at the park today. */
export const CHALLENGE_DELAYS = [
  { label: "In 15 min", minutes: 15 },
  { label: "In 30 min", minutes: 30 },
  { label: "In 1 hour", minutes: 60 },
] as const;

/** Round coordinates (~11 m) so small GPS jitter does not refetch. */
export const roundCoordinate = (value: number) =>
  Math.round(value * 10_000) / 10_000;

/* ---------- Tournament play ---------- */

/** Short nudge for the collapsed bar when the player has something to do. */
const stateNudge = (event: ActiveModeEvent) => {
  const court = event.nextMatch?.courtLabel;
  switch (event.viewer.state) {
    case "check_in_open": {
      return "Check-in is open";
    }
    case "match_ready": {
      return court ? `You're up on ${court}` : "You're up";
    }
    case "playing": {
      return "Report your score when you finish";
    }
    case "confirm_score": {
      return "Confirm your score";
    }
    case "score_disputed": {
      return "Scores don't match";
    }
    default: {
      return null;
    }
  }
};

/** A score from the viewer's side first: "11–7" means the viewer had 11. */
export const viewerScore = (score: ActiveModeScore, side: Side) =>
  side === "one"
    ? `${score.playerOne}–${score.playerTwo}`
    : `${score.playerTwo}–${score.playerOne}`;

export const pendingScoreText = (match: ActiveModeNextMatch) =>
  match.pendingScore
    ? viewerScore(
        {
          playerOne: match.pendingScore.playerOneScore,
          playerTwo: match.pendingScore.playerTwoScore,
        },
        match.viewerSide
      )
    : null;

export type PrimaryAction = "report_score" | "confirm_score" | "bracket" | null;

export interface TournamentCard {
  action: PrimaryAction;
  actionLabel: string | null;
  detail: string | null;
  title: string;
}

const versus = (match: { opponentLabel: string | null; round: number }) =>
  [
    match.opponentLabel ? `vs ${match.opponentLabel}` : "Opponent TBD",
    `Round ${match.round}`,
  ].join(" · ");

/** The main tournament card: what is going on and the one thing to do. */
// oxlint-disable-next-line complexity -- One case per tournament state.
export const tournamentCard = (event: ActiveModeEvent): TournamentCard => {
  const match = event.nextMatch;
  const last = event.lastResult;
  const bracket = { action: "bracket" as const, actionLabel: "See bracket" };
  switch (event.viewer.state) {
    case "spectating": {
      return {
        ...bracket,
        detail:
          "You're not in the draw. Follow along or find the next event here.",
        title: "Watching",
      };
    }
    case "waitlisted": {
      return {
        ...bracket,
        detail: "We'll send you a notification if a spot opens.",
        title: "You're on the waitlist",
      };
    }
    case "registered": {
      return {
        action: null,
        actionLabel: null,
        detail: match
          ? versus(match)
          : "Your first match shows here once the draw is out.",
        title: "You're registered",
      };
    }
    case "check_in_open": {
      return {
        action: null,
        actionLabel: null,
        detail: "You're checked in as soon as you're at the courts.",
        title: "Check-in is open",
      };
    }
    case "checked_in": {
      return {
        ...bracket,
        detail: match ? versus(match) : "Watch here for your court.",
        title: "You're checked in",
      };
    }
    case "match_ready": {
      return {
        action: "report_score",
        actionLabel: "Report score",
        detail: match ? versus(match) : null,
        title: match?.courtLabel
          ? `You're up on ${match.courtLabel}`
          : "You're up",
      };
    }
    case "playing": {
      return {
        action: "report_score",
        actionLabel: "Report score",
        detail: match ? versus(match) : null,
        title: match?.courtLabel
          ? `Playing on ${match.courtLabel}`
          : "Match in progress",
      };
    }
    case "score_sent": {
      return {
        action: null,
        actionLabel: null,
        detail: `Waiting for ${match?.opponentLabel ?? "your opponent"} to confirm.`,
        title: `You sent ${match ? pendingScoreText(match) : "your score"}`,
      };
    }
    case "confirm_score": {
      const text = match ? pendingScoreText(match) : null;
      return {
        action: "confirm_score",
        actionLabel: text ? `Confirm ${text}` : "Confirm",
        detail: "Confirm if that's right, or send the score you had.",
        title: `${match?.opponentLabel ?? "Your opponent"} reported ${text ?? "a score"}`,
      };
    }
    case "score_disputed": {
      return {
        action: "report_score",
        actionLabel: "Send score again",
        detail: "The organizer has been told and will settle it.",
        title: "Scores don't match",
      };
    }
    case "eliminated": {
      return {
        ...bracket,
        detail: last?.score
          ? `Lost ${viewerScore(last.score, last.viewerSide)} to ${last.opponentLabel ?? "your opponent"}. Thanks for playing.`
          : "Thanks for playing.",
        title: `Out in round ${last?.round ?? 1}`,
      };
    }
    case "finished": {
      const { losses, wins } = event.viewer.record;
      return {
        action: "bracket",
        actionLabel: "Final results",
        detail: wins + losses > 0 ? `You went ${wins}–${losses}.` : null,
        title: "Event finished",
      };
    }
    default: {
      return {
        ...bracket,
        detail: last?.score
          ? `${last.won ? "Won" : "Lost"} ${viewerScore(last.score, last.viewerSide)} vs ${last.opponentLabel ?? "your opponent"}. Next match shows here.`
          : "Your next match shows here.",
        title: last?.won
          ? `You won round ${last.round}`
          : "Waiting for your next match",
      };
    }
  }
};

/** "Record 2–1 · #3 in standings"; the finished card already says the record. */
export const recordLine = (event: ActiveModeEvent) => {
  const { losses, wins } = event.viewer.record;
  const rank = event.viewer.rank ? `#${event.viewer.rank} in standings` : null;
  if (event.viewer.state === "finished") {
    return rank;
  }
  return wins + losses > 0
    ? [`Record ${wins}–${losses}`, rank].filter(Boolean).join(" · ")
    : rank;
};

export type ScoreSubmission =
  | { error: string }
  | { playerOneScore: number; playerTwoScore: number; winnerUserId: string };

const MAX_GAME_SCORE = 99;

const validGameScore = (value: number) =>
  Number.isInteger(value) && value >= 0 && value <= MAX_GAME_SCORE;

/** Turns "my score / their score" into the server's player one/two shape. */
export const buildScoreSubmission = (
  match: ActiveModeNextMatch,
  mine: number,
  theirs: number
): ScoreSubmission => {
  if (!(validGameScore(mine) && validGameScore(theirs))) {
    return { error: "Enter both scores." };
  }
  if (mine === theirs) {
    return { error: "A match needs a winner." };
  }
  const viewerId =
    match.viewerSide === "one" ? match.playerOneUserId : match.playerTwoUserId;
  const opponentId =
    match.viewerSide === "one" ? match.playerTwoUserId : match.playerOneUserId;
  if (!(viewerId && opponentId)) {
    return { error: "Your opponent isn't set yet." };
  }
  return {
    playerOneScore: match.viewerSide === "one" ? mine : theirs,
    playerTwoScore: match.viewerSide === "one" ? theirs : mine,
    winnerUserId: mine > theirs ? viewerId : opponentId,
  };
};

/** Sends back the opponent's score as-is, which confirms it. */
export const confirmSubmission = (match: ActiveModeNextMatch) =>
  match.pendingScore
    ? {
        playerOneScore: match.pendingScore.playerOneScore,
        playerTwoScore: match.pendingScore.playerTwoScore,
        winnerUserId: match.pendingScore.winnerUserId,
      }
    : null;

export const scheduleRowLabel = (row: ActiveModeScheduleRow) => {
  if (row.score) {
    const result = row.won ? "Won" : "Lost";
    return `${result} ${viewerScore(row.score, row.viewerSide)}`;
  }
  if (row.status === "in_progress") {
    return "Playing now";
  }
  return row.courtLabel ?? "Court TBD";
};

/* ---------- Park mode ---------- */

export const hourLabel = (hour: number) => {
  const suffix = hour >= 12 ? "PM" : "AM";
  const display = hour % 12 === 0 ? 12 : hour % 12;
  return `${display} ${suffix}`;
};

/** "Usually busy around now", from the anonymous busy-by-hour curve. */
export const busyNowLabel = (busy: number[], hour: number) => {
  if (!busy.some((value) => value > 0)) {
    return "Not enough check-ins yet to show busy times";
  }
  const value = busy[hour] ?? 0;
  if (value >= 67) {
    return "Usually busy around now";
  }
  if (value >= 34) {
    return "Usually steady around now";
  }
  return value > 0 ? "Usually quiet around now" : "Usually empty around now";
};

export const peakHourLabel = (busy: number[]) => {
  const peak = Math.max(...busy, 0);
  if (peak === 0) {
    return null;
  }
  return `Busiest around ${hourLabel(busy.indexOf(peak))}`;
};

/** Heat-map cell strength for one hour: 0 (none) to 4 (busiest). */
export const busyLevel = (value: number) => Math.min(4, Math.ceil(value / 25));

/** "4 players here · 1 friend · 1 looking" for the players heading. */
export const playersHereSummary = (
  count: number,
  shown: ActiveModePlayer[]
) => {
  if (count === 0) {
    return "No one else here yet";
  }
  const friends = shown.filter((player) => player.friend).length;
  const looking = shown.filter((player) => player.lookingFor).length;
  return [
    count === 1 ? "1 player here" : `${count} players here`,
    friends ? `${friends} friend${friends === 1 ? "" : "s"}` : null,
    looking ? `${looking} looking for a game` : null,
  ]
    .filter(Boolean)
    .join(" · ");
};

/** Players we can't name: here, but not friends and not looking. */
export const hiddenPlayersNote = (count: number, shown: number) => {
  const hidden = Math.max(0, count - shown);
  if (hidden === 0) {
    return null;
  }
  return hidden === 1
    ? "1 other player is here. Only friends and players looking for a game show by name."
    : `${hidden} other players are here. Only friends and players looking for a game show by name.`;
};

export const playerTag = (player: ActiveModePlayer) => {
  if (player.lookingFor) {
    return `Looking for ${player.lookingFor}`;
  }
  return player.friend ? "Friend" : null;
};

export const MATCH_MODES: { label: string; value: MatchMode }[] = [
  { label: "Doubles", value: "doubles" },
  { label: "Singles", value: "singles" },
];

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

/** "Tuesdays · 6:30 PM" from a league's weekday and "18:30" start time. */
export const leagueWhen = (
  dayOfWeek: number | null,
  startTime: string | null
) => {
  const day =
    dayOfWeek !== null && dayOfWeek >= 0 && dayOfWeek <= 6
      ? `${WEEKDAYS[dayOfWeek]}s`
      : null;
  const parts = startTime
    ? /^(?<hours>\d{1,2}):(?<minutes>\d{2})/u.exec(startTime)?.groups
    : undefined;
  const hours = Number(parts?.hours);
  const time = parts
    ? `${hours % 12 === 0 ? 12 : hours % 12}:${parts.minutes} ${hours >= 12 ? "PM" : "AM"}`
    : null;
  return [day, time].filter(Boolean).join(" · ") || "Schedule coming soon";
};

export const formatMoney = (cents: number) =>
  `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;

export const feeLabel = (cents: number) =>
  cents > 0 ? `${formatMoney(cents)} entry` : "Free";

/** Players/Teams wording for a league's format. */
export const matchupLabel = (matchupType: string) => {
  if (matchupType === "team") {
    return "Teams";
  }
  return matchupType === "singles" ? "Singles" : "Doubles";
};

/* ---------- Casters ---------- */

export type CasterPackage = "match" | "two_hours" | "event";

const DEFAULT_EVENT_HOURS = 8;

/** Same hours the server books for each package. */
export const casterPackageHours = (
  pkg: CasterPackage,
  event: { endsAt: string | null; startsAt: string } | null,
  now: number
) => {
  if (pkg === "match") {
    return 1;
  }
  if (pkg === "two_hours" || !event) {
    return 2;
  }
  const startsAt = Date.parse(event.startsAt);
  const start = Math.max(startsAt, now);
  const end = event.endsAt
    ? Date.parse(event.endsAt)
    : startsAt + DEFAULT_EVENT_HOURS * 3_600_000;
  const hours = Math.ceil((end - start) / 3_600_000);
  return Math.min(10, Math.max(2, hours));
};

export interface CasterOption {
  hours: number;
  id: CasterPackage;
  label: string;
  priceLabel: string;
}

/** The packages that fit right now, each with an estimated price. */
export const casterOptions = (
  quote: ActiveModeCasterQuote,
  event: ActiveModeEvent | null,
  now: number
): CasterOption[] => {
  const packages: { id: CasterPackage; label: string }[] = [
    ...(event?.nextMatch
      ? [{ id: "match" as const, label: "This match" }]
      : []),
    { id: "two_hours", label: "2 hours" },
    ...(event ? [{ id: "event" as const, label: "Rest of the event" }] : []),
  ];
  return packages.map((pkg) => {
    const hours = casterPackageHours(pkg.id, event, now);
    return {
      ...pkg,
      hours,
      priceLabel: quote.hourlyRateCents
        ? `about ${formatMoney(quote.hourlyRateCents * hours)}`
        : "price set by the caster",
    };
  });
};

export const casterAvailability = (quote: ActiveModeCasterQuote) => {
  if (quote.nearbyCount === 0) {
    return "No casters cover this park yet. Your request stays open for new casters.";
  }
  const rate = quote.hourlyRateCents
    ? ` · usually ${formatMoney(quote.hourlyRateCents)}/hr`
    : "";
  return quote.nearbyCount === 1
    ? `1 caster nearby${rate}`
    : `${quote.nearbyCount} casters nearby${rate}`;
};

/** A short line for the caster tile; the sub-view shows the full one. */
export const casterTileSub = (quote: ActiveModeCasterQuote) => {
  if (quote.nearbyCount === 0) {
    return "None nearby yet";
  }
  return quote.hourlyRateCents
    ? `${quote.nearbyCount} nearby · ${formatMoney(quote.hourlyRateCents)}/hr`
    : `${quote.nearbyCount} nearby`;
};

export const casterStatusLabel = (job: ActiveModeCasterJob) => {
  switch (job.status) {
    case "accepted": {
      return `${job.casterName ?? "Your caster"} is on the way`;
    }
    case "arrived": {
      return `${job.casterName ?? "Your caster"} is here`;
    }
    case "recording": {
      return "Recording now";
    }
    case "uploading": {
      return "Uploading your video";
    }
    default: {
      return "Finding a caster";
    }
  }
};

export const casterNeedsPayment = (job: ActiveModeCasterJob) =>
  job.priceCents > 0 && job.paymentStatus === "unpaid";

/* ---------- Condensed sheet ---------- */

/** Caption under the live count on the heat card. Strangers stay a number. */
export const heatCaption = (count: number) => {
  if (count === 0) {
    return "Just you here right now";
  }
  return count === 1 ? "other player here now" : "other players here now";
};

/** Web path where a player starts a live stream. */
export const GO_LIVE_PATH = "/u/studio/live";
