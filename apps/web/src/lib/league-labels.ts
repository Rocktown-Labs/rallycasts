import type {
  LeagueSessionFormat,
  LeagueStatus,
} from "@/lib/hooks/use-leagues";

export const leagueFormatLabels: Record<LeagueSessionFormat, string> = {
  fixed_shuffle: "Fixed teams shuffle",
  pool_play: "Pool play",
  social_rotate: "Social rotate",
  up_down_ladder: "Up & down ladder",
};

export const LEAGUE_CAPACITY_MIN = 4;
export const LEAGUE_CAPACITY_MAX = 512;

export interface LeagueCapacityCopy {
  label: string;
  plural: string;
  singular: string;
}

const capacityLabel = (unit: "players" | "teams") =>
  `Max ${unit} (${LEAGUE_CAPACITY_MIN}–${LEAGUE_CAPACITY_MAX})`;

export const leagueCapacityCopy = ({
  matchupType,
  sessionFormat,
}: {
  matchupType?: string | null;
  sessionFormat?: string | null;
}): LeagueCapacityCopy => {
  const isTeamFormat =
    matchupType === "team" ||
    sessionFormat === "fixed_shuffle" ||
    sessionFormat === "pool_play";
  if (isTeamFormat) {
    return {
      label: capacityLabel("teams"),
      plural: "teams",
      singular: "team",
    };
  }
  return {
    label: capacityLabel("players"),
    plural: "players",
    singular: "player",
  };
};

const LEAGUE_STATUS_LABELS: Record<LeagueStatus, string> = {
  active: "In season",
  cancelled: "Cancelled",
  completed: "Completed",
  drafting: "Draft",
  playoffs: "Playoffs",
  recruiting: "Open to join",
};

/** Loose lookup for API strings; the record above stays exhaustive. */
export const leagueStatusLabels: Record<string, string> = LEAGUE_STATUS_LABELS;

export const leagueVisibilityCopy: Record<
  "hidden" | "private" | "public",
  { description: string; label: string }
> = {
  hidden: {
    description:
      "Only organizers can see it. Use this while you are still setting up.",
    label: "Hidden",
  },
  private: {
    description:
      "Not listed anywhere. Players join with the invite link you share.",
    label: "Invite only",
  },
  public: {
    description:
      "Listed on Events and your club page. Anyone signed in can join.",
    label: "Public",
  },
};

export const leagueMatchupLabels: Record<
  "doubles" | "singles" | "team",
  string
> = {
  doubles: "Doubles",
  singles: "Singles",
  team: "Teams",
};

export interface LeaguePresetCopy {
  containerType: "ladder" | "league";
  defaultMaxUnits: number;
  defaultSeasonWeeks: number;
  /** Short plain-English steps shown on the preset card and summary. */
  howItWorks: string[];
  matchupTypes: ("doubles" | "singles" | "team")[];
  name: string;
  sessionFormat: LeagueSessionFormat;
  summary: string;
  tag: string;
}

/**
 * Plain-English preset copy (Cameron call #2). Mirrors the server presets in
 * apps/server/src/lib/league/presets.ts; keep the two in sync.
 */
export const LEAGUE_PRESETS: LeaguePresetCopy[] = [
  {
    containerType: "league",
    defaultMaxUnits: 24,
    defaultSeasonWeeks: 8,
    howItWorks: [
      "Players sign up on their own, no partner needed.",
      "Each round you get a new partner and new opponents.",
      "Your personal wins and points decide the standings.",
    ],
    matchupTypes: ["doubles", "singles"],
    name: "Social Rotate",
    sessionFormat: "social_rotate",
    summary:
      "Show up solo and get mixed in. New partners and opponents every round.",
    tag: "Best for meetups",
  },
  {
    containerType: "league",
    defaultMaxUnits: 16,
    defaultSeasonWeeks: 8,
    howItWorks: [
      "Players sign up with a partner and stay together all season.",
      "Each round your team plays a different team.",
      "Team wins and point difference decide the standings.",
    ],
    matchupTypes: ["doubles", "singles"],
    name: "Fixed Teams Shuffle",
    sessionFormat: "fixed_shuffle",
    summary:
      "Bring a partner. Your team plays a different team each round, all season long.",
    tag: "Best for partners",
  },
  {
    containerType: "league",
    defaultMaxUnits: 32,
    defaultSeasonWeeks: 8,
    howItWorks: [
      "Each night teams are split into small groups of similar level.",
      "Everyone in a group plays each other once.",
      "Group results roll up into the season standings.",
    ],
    matchupTypes: ["doubles", "singles", "team"],
    name: "Pool Play",
    sessionFormat: "pool_play",
    summary:
      "Teams are split into small balanced groups, and everyone in a group plays each other once.",
    tag: "Best for big groups",
  },
  {
    containerType: "ladder",
    defaultMaxUnits: 32,
    defaultSeasonWeeks: 10,
    howItWorks: [
      "Every player sits on a Step. Step 1 is the top of the ladder.",
      "Each night you play on a court with 3 other players near your Step, with a new partner each game.",
      "The top 2 on each court move up one Step and the bottom 2 move down one Step.",
      "New players start in the middle of the ladder and find their level within a few nights.",
    ],
    matchupTypes: ["doubles", "singles"],
    name: "Up & Down Ladder",
    sessionFormat: "up_down_ladder",
    summary:
      "Play people at your level. Finish in the top 2 on your court to move up a Step, or the bottom 2 to move down.",
    tag: "Ongoing ladder",
  },
];

export const findLeaguePreset = (sessionFormat: string | null | undefined) =>
  LEAGUE_PRESETS.find((preset) => preset.sessionFormat === sessionFormat) ??
  null;

export const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

/** "18:30" → "6:30 PM"; returns null for anything that isn't HH:MM. */
export const formatLeagueTime = (startTime: string | null | undefined) => {
  const match = /^(?<hh>\d{2}):(?<mm>\d{2})$/u.exec(startTime ?? "");
  if (!match?.groups) {
    return null;
  }
  const { hh, mm: minutes } = match.groups;
  const hours = Number(hh);
  if (hours > 23 || Number(minutes) > 59) {
    return null;
  }
  const suffix = hours >= 12 ? "PM" : "AM";
  const displayHours = hours % 12 === 0 ? 12 : hours % 12;
  return `${displayHours}:${minutes} ${suffix}`;
};

/** Weekly rhythm in plain words, e.g. "Tuesdays at 6:30 PM". */
export const formatLeagueRhythm = ({
  dayOfWeek,
  startTime,
}: {
  dayOfWeek?: number | null;
  startTime?: string | null;
}) => {
  const day =
    typeof dayOfWeek === "number" ? WEEKDAY_NAMES[dayOfWeek] : undefined;
  const time = formatLeagueTime(startTime);
  if (day && time) {
    return `${day}s at ${time}`;
  }
  if (day) {
    return `${day}s`;
  }
  if (time) {
    return `Weekly at ${time}`;
  }
  return "Schedule coming soon";
};

export const formatEntryFee = (cents: number | null | undefined) =>
  cents && cents > 0
    ? `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)} entry`
    : "Free";

/** Parses "25" or "25.50" dollars into cents; null when invalid. */
export const dollarsToCents = (value: string) => {
  const trimmed = value.trim();
  if (trimmed === "") {
    return 0;
  }
  if (!/^\d+(?:\.\d{1,2})?$/u.test(trimmed)) {
    return null;
  }
  return Math.round(Number(trimmed) * 100);
};

export const parseLeagueCapacity = (value: string) => {
  if (!/^\d+$/u.test(value.trim())) {
    return null;
  }
  const parsed = Number(value);
  return parsed >= LEAGUE_CAPACITY_MIN && parsed <= LEAGUE_CAPACITY_MAX
    ? parsed
    : null;
};

/** "12 of 24 players" / "3 of 16 teams". */
export const formatLeagueCapacity = (league: {
  currentUnits: number;
  matchupType?: string | null;
  maxUnits: number | null;
  sessionFormat?: string | null;
}) => {
  const copy = leagueCapacityCopy(league);
  return league.maxUnits
    ? `${league.currentUnits} of ${league.maxUnits} ${copy.plural}`
    : `${league.currentUnits} ${
        league.currentUnits === 1 ? copy.singular : copy.plural
      }`;
};

/** Current site origin; falls back to production during SSR. */
export const siteOrigin = () =>
  typeof window === "undefined"
    ? "https://rallycasts.com"
    : window.location.origin;

/**
 * Shareable join link. Hidden leagues have no public page, so they get no
 * link; invite-only leagues carry their `?code=`.
 */
export const leagueJoinUrl = (
  origin: string,
  league: { id: string; joinCode?: string | null; visibility: string }
) => {
  if (league.visibility === "hidden") {
    return null;
  }
  const base = `${origin}/leagues/${league.id}`;
  return league.visibility !== "public" && league.joinCode
    ? `${base}?code=${encodeURIComponent(league.joinCode)}`
    : base;
};
