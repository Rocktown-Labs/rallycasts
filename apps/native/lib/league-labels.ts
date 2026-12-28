import { formatClockTime } from "@/lib/time-format";

export type LeagueContainer = "league" | "ladder";
export type LeagueSessionFormat =
  | "social_rotate"
  | "fixed_shuffle"
  | "pool_play"
  | "up_down_ladder";
export type LeagueVisibility = "public" | "private" | "hidden";

export const LEAGUE_CAPACITY_MIN = 4;
export const LEAGUE_CAPACITY_MAX = 512;

export const leagueFormatLabels: Record<LeagueSessionFormat, string> = {
  fixed_shuffle: "Fixed teams shuffle",
  pool_play: "Pool play",
  social_rotate: "Social rotate",
  up_down_ladder: "Up & down ladder",
};

export interface LeagueFormatPresetInfo {
  containerType: LeagueContainer;
  defaultCapacity: number;
  description: string;
  format: LeagueSessionFormat;
  howItWorks: string;
  label: string;
}

export const LEAGUE_FORMAT_PRESETS: LeagueFormatPresetInfo[] = [
  {
    containerType: "league",
    defaultCapacity: 24,
    description: "Rotate partners and opponents each round.",
    format: "social_rotate",
    howItWorks:
      "Players sign up solo, check in each night, and rotate partners across balanced rounds.",
    label: "Social rotate",
  },
  {
    containerType: "league",
    defaultCapacity: 16,
    description: "Fixed doubles pairs or teams play a season schedule.",
    format: "fixed_shuffle",
    howItWorks:
      "Teams stay together all season, rotate opponents each week, and can use subs when a partner is out.",
    label: "Fixed teams shuffle",
  },
  {
    containerType: "league",
    defaultCapacity: 32,
    description: "Balanced pools with optional top-seed playoffs.",
    format: "pool_play",
    howItWorks:
      "Players or teams are seeded into balanced pools for round-robin play each session.",
    label: "Pool play",
  },
  {
    containerType: "ladder",
    defaultCapacity: 32,
    description: "Continuous skill ladder with nightly Step moves.",
    format: "up_down_ladder",
    howItWorks:
      "4-player pods play 3 rotating-partner games. Top 2 move up 1 Step and bottom 2 move down 1 Step; newcomers start at the median Step.",
    label: "Up & down ladder",
  },
];

export interface LeagueCapacityCopy {
  label: string;
  plural: string;
  singular: string;
}

const capacityLabel = (target: "players" | "teams") =>
  `Max ${target} (${LEAGUE_CAPACITY_MIN}–${LEAGUE_CAPACITY_MAX})`;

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

export const leagueStatusLabel = (status: string): string => {
  switch (status) {
    case "recruiting":
      return "Open";
    case "active":
      return "Active";
    case "playoffs":
      return "Playoffs";
    case "completed":
      return "Completed";
    case "cancelled":
      return "Cancelled";
    case "drafting":
      return "Drafting";
    default:
      return status;
  }
};

export const WEEKDAY_LABELS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

export const formatLeagueRhythm = (
  dayOfWeek: number | null | undefined,
  startTime: string | null | undefined
): string | null => {
  const day =
    typeof dayOfWeek === "number" && dayOfWeek >= 0 && dayOfWeek <= 6
      ? WEEKDAY_LABELS[dayOfWeek]
      : null;
  const time = formatClockTime(startTime) ?? startTime;
  if (day && time) {
    return `${day}s · ${time}`;
  }
  if (day) {
    return `${day}s`;
  }
  if (time) {
    return time;
  }
  return null;
};

export const formatEntryFee = (entryFeeCents: number): string => {
  if (entryFeeCents <= 0) {
    return "Free";
  }
  const decimals = entryFeeCents % 100 === 0 ? 0 : 2;
  return `$${(entryFeeCents / 100).toFixed(decimals)}`;
};

export const buildLeagueShareUrl = (
  leagueId: string,
  joinCode?: string | null
): string =>
  joinCode
    ? `https://rallycasts.com/leagues/${leagueId}?code=${joinCode}`
    : `https://rallycasts.com/leagues/${leagueId}`;
