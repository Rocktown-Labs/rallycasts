import { fail, ok } from "./types";
import type {
  DomainResult,
  LeagueContainer,
  LegacyLeagueFormat,
  MatchupType,
  SessionFormat,
  StandingSortKey,
} from "./types";

/** API ceiling for players/teams. Not a product cap; the schema has none. */
export const FLEXIBLE_CAP_MAX = 512;
/** Minimum entrants for doubles presets. */
export const MIN_ENTRANTS = 4;
/** Minimum entrants for singles presets. */
export const MIN_SINGLES_ENTRANTS = 2;

export const DEFAULT_LADDER_STEP_FLOOR = 10;
export const LADDER_STEP_FLOOR_MIN = 2;
export const LADDER_STEP_FLOOR_MAX = 50;
export const DEFAULT_LADDER_ROLLING_CAP = 20;
export const DEFAULT_PARTICIPATION_MIN_PCT = 50;
export const DEFAULT_PARTICIPATION_GRACE_SESSIONS = 3;
export const DEFAULT_CHECK_IN_WINDOW_MINUTES = 30;
export const POOL_SIZE_MIN = 3;
export const POOL_SIZE_MAX = 6;

export const LEAGUE_DEFAULT_SORT: StandingSortKey[] = [
  "win_pct",
  "avg_point_diff",
  "sessions_played",
  "points_for",
  "name",
];

export const LADDER_DEFAULT_SORT: StandingSortKey[] = [
  "ladder_step",
  "avg_point_diff",
  "last_played_at",
  "points_for",
  "name",
];

export interface PresetConfig {
  containerType: LeagueContainer;
  defaultMatchupType: MatchupType;
  allowedMatchupTypes: MatchupType[];
  defaultMaxUnits: number;
  defaultRoundsPerNight: number;
  defaultPointTarget: 11 | 15 | 21;
  defaultWinBy: 1 | 2;
  defaultBestOf: 1 | 3 | 5;
  defaultPoolSize: number;
  defaultSeasonWeeks: number;
  defaultSort: StandingSortKey[];
  requiresTeams: boolean;
  usesPods: boolean;
  label: string;
  /** One plain-English sentence for cards and pickers. */
  summary: string;
  /** Short plain-English steps for help text, for people new to the format. */
  howItWorks: string[];
}

export const PRESETS: Record<SessionFormat, PresetConfig> = {
  fixed_shuffle: {
    allowedMatchupTypes: ["doubles", "singles"],
    containerType: "league",
    defaultBestOf: 1,
    defaultMatchupType: "doubles",
    defaultMaxUnits: 16,
    defaultPointTarget: 11,
    defaultPoolSize: 4,
    defaultRoundsPerNight: 3,
    defaultSeasonWeeks: 8,
    defaultSort: LEAGUE_DEFAULT_SORT,
    defaultWinBy: 2,
    howItWorks: [
      "You sign up with a partner and stay a team all season.",
      "Each round your team plays a different team, and the opponents change from week to week.",
      "If your partner can't make it, a sub can fill in and your team still gets the result.",
      "Team wins and point differential add up into the season standings.",
    ],
    label: "Fixed Teams Shuffle",
    requiresTeams: true,
    summary:
      "Bring a partner. Your team plays a different team each round, all season long.",
    usesPods: false,
  },
  pool_play: {
    allowedMatchupTypes: ["doubles", "singles", "team"],
    containerType: "league",
    defaultBestOf: 1,
    defaultMatchupType: "doubles",
    defaultMaxUnits: 32,
    defaultPointTarget: 11,
    defaultPoolSize: 4,
    defaultRoundsPerNight: 3,
    defaultSeasonWeeks: 8,
    defaultSort: LEAGUE_DEFAULT_SORT,
    defaultWinBy: 2,
    howItWorks: [
      "Teams are split into small groups called pools, usually 4 teams each.",
      "Pools are balanced, so each one gets a mix of stronger and newer teams.",
      "Inside your pool, every team plays every other team once.",
      "The best teams from the standings can move on to a playoff bracket.",
    ],
    label: "Pool Play",
    requiresTeams: true,
    summary:
      "Teams are split into small balanced groups, and everyone in a group plays each other once.",
    usesPods: false,
  },
  social_rotate: {
    allowedMatchupTypes: ["doubles", "singles"],
    containerType: "league",
    defaultBestOf: 1,
    defaultMatchupType: "doubles",
    defaultMaxUnits: 24,
    defaultPointTarget: 11,
    defaultPoolSize: 4,
    defaultRoundsPerNight: 4,
    defaultSeasonWeeks: 8,
    defaultSort: LEAGUE_DEFAULT_SORT,
    defaultWinBy: 2,
    howItWorks: [
      "No partner needed. Everyone who checks in is mixed into games on the open courts.",
      "Every round you get a new partner and new opponents, so you meet the whole group.",
      "If the numbers don't split evenly, a few players sit out one round, and the app rotates who sits so it stays fair.",
      "Your wins and point differential add up over the season for the standings.",
    ],
    label: "Social Rotate",
    requiresTeams: false,
    summary:
      "Show up solo and get mixed in. New partners and opponents every round.",
    usesPods: false,
  },
  up_down_ladder: {
    allowedMatchupTypes: ["doubles", "singles"],
    containerType: "ladder",
    defaultBestOf: 1,
    defaultMatchupType: "doubles",
    defaultMaxUnits: 32,
    defaultPointTarget: 11,
    defaultPoolSize: 4,
    defaultRoundsPerNight: 3,
    defaultSeasonWeeks: 10,
    defaultSort: LADDER_DEFAULT_SORT,
    defaultWinBy: 2,
    howItWorks: [
      "Every player is on a Step. Step 1 is the top level, and bigger numbers are lower levels. Several players can share the same Step.",
      "Each night you're put on a court with 3 other players from Steps close to yours.",
      "Your group plays 3 short games, and you get a different partner from the group each game, so it's about your own play, not a fixed partner.",
      "At the end of the night, the top 2 players on each court move up one Step, and the bottom 2 move down one Step.",
      "New players start in the middle of the ladder and find their level within a few weeks.",
    ],
    label: "Up & Down Ladder",
    requiresTeams: false,
    summary:
      "Play people at your level. Finish in the top 2 on your court to move up a Step, or the bottom 2 to move down.",
    usesPods: true,
  },
};

export const SESSION_FORMATS = Object.keys(PRESETS) as SessionFormat[];

export interface LeagueDefaults {
  preset: PresetConfig;
  matchupType: MatchupType;
  sort: StandingSortKey[];
  roundsPerNight: number;
  bestOf: 1 | 3 | 5;
}

/**
 * Validates a container/format/matchup combination and returns the defaults
 * to prefill. `ladder` only allows `up_down_ladder`; `league` allows the
 * other three. A singles ladder plays one best-of-3 per night.
 */
export const resolveLeagueDefaults = (input: {
  containerType: LeagueContainer;
  sessionFormat: SessionFormat;
  matchupType?: MatchupType;
}): DomainResult<LeagueDefaults> => {
  const preset = PRESETS[input.sessionFormat];
  if (!preset) {
    return fail("VALIDATION_ERROR", "Unknown session format.", {
      sessionFormat: input.sessionFormat,
    });
  }
  if (preset.containerType !== input.containerType) {
    return fail(
      "VALIDATION_ERROR",
      input.containerType === "ladder"
        ? "Ladders use the Up & Down Ladder format."
        : "Up & Down Ladder is only available for ladders.",
      {
        containerType: input.containerType,
        sessionFormat: input.sessionFormat,
      }
    );
  }
  const matchupType = input.matchupType ?? preset.defaultMatchupType;
  if (!preset.allowedMatchupTypes.includes(matchupType)) {
    return fail(
      "VALIDATION_ERROR",
      `${preset.label} doesn't support ${matchupType} matchups.`,
      { allowed: preset.allowedMatchupTypes, matchupType }
    );
  }
  const singlesLadder =
    input.sessionFormat === "up_down_ladder" && matchupType === "singles";
  return ok({
    bestOf: singlesLadder ? 3 : preset.defaultBestOf,
    matchupType,
    preset,
    roundsPerNight: singlesLadder ? 1 : preset.defaultRoundsPerNight,
    sort: [...preset.defaultSort],
  });
};

/** Minimum entrants a league needs before it can generate matchups. */
export const minimumEntrants = (matchupType: MatchupType) =>
  matchupType === "singles" ? MIN_SINGLES_ENTRANTS : MIN_ENTRANTS;

/** Flexible capacity: any whole number from the minimum up to 512. */
export const validateMaxUnits = (
  maxUnits: number,
  matchupType: MatchupType
): DomainResult<number> => {
  const minimum = minimumEntrants(matchupType);
  if (
    !Number.isInteger(maxUnits) ||
    maxUnits < minimum ||
    maxUnits > FLEXIBLE_CAP_MAX
  ) {
    return fail(
      "VALIDATION_ERROR",
      `Capacity must be a whole number from ${minimum} to ${FLEXIBLE_CAP_MAX}.`,
      { maxUnits, maximum: FLEXIBLE_CAP_MAX, minimum }
    );
  }
  return ok(maxUnits);
};

/** Value written to the legacy `league.format` column on create/update. */
export const legacyFormatMirror = (
  containerType: LeagueContainer,
  sessionFormat: SessionFormat,
  matchupType: MatchupType
): LegacyLeagueFormat => {
  if (containerType === "ladder" || sessionFormat === "up_down_ladder") {
    return "ladder";
  }
  if (sessionFormat === "pool_play") {
    return "squad_ab";
  }
  if (sessionFormat === "social_rotate" && matchupType === "singles") {
    return "singles";
  }
  return "doubles_fixed";
};

/** Reads the legacy `league.format` column into the modern model. */
export const legacyFormatToModern = (
  format: string
): {
  containerType: LeagueContainer;
  sessionFormat: SessionFormat;
  matchupType: MatchupType;
} => {
  switch (format) {
    case "ladder": {
      return {
        containerType: "ladder",
        matchupType: "doubles",
        sessionFormat: "up_down_ladder",
      };
    }
    case "singles": {
      return {
        containerType: "league",
        matchupType: "singles",
        sessionFormat: "social_rotate",
      };
    }
    case "squad_ab":
    case "mlp_draft": {
      return {
        containerType: "league",
        matchupType: "team",
        sessionFormat: "pool_play",
      };
    }
    default: {
      return {
        containerType: "league",
        matchupType: "doubles",
        sessionFormat: "fixed_shuffle",
      };
    }
  }
};
