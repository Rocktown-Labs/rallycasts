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
  id: string;
  image: string | null;
  name: string;
  username: string | null;
}

export interface ActiveModeEvent {
  checkInOpensAt: string;
  endsAt: string | null;
  eventType: string;
  id: string;
  name: string;
  nextMatch: {
    courtLabel: string | null;
    id: string;
    opponentLabel: string | null;
    round: number;
    scheduledAt: string | null;
    status: string;
  } | null;
  phase: ActiveEventPhase;
  startsAt: string;
  viewer: { checkedIn: boolean; registered: boolean };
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
      event: ActiveModeEvent | null;
      league: ActiveModeLeague | null;
      playersHere: ActiveModePlayer[];
      playersHereCount: number;
      serverTime: string;
      venue: ActiveModeVenue;
      viewerHere: boolean;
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
    return "No one else checked in";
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
  return viewer.registered ? "You're registered" : null;
};

export const EMPTY_PLAYERS_HINT =
  "No one else has checked in yet. Tap I'm here so others can find you.";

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
