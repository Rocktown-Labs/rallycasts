/**
 * Shared pure types for the league & ladder domain engine (Phase 2A-02).
 *
 * Everything under `lib/league/` (except the DB adapters added by later PRs)
 * is pure TypeScript: no DB, Hono, schema, or `cloudflare:workers` imports,
 * so it runs in vitest without D1 and stays deterministic.
 */

export type LeagueContainer = "league" | "ladder";
export type SessionFormat =
  | "social_rotate"
  | "fixed_shuffle"
  | "pool_play"
  | "up_down_ladder";
export type MatchupType = "doubles" | "singles" | "team";

/** Runtime enum values for request validation, kept next to their types. */
export const LEAGUE_CONTAINERS = [
  "league",
  "ladder",
] as const satisfies readonly LeagueContainer[];
export const MATCHUP_TYPES = [
  "doubles",
  "singles",
  "team",
] as const satisfies readonly MatchupType[];
export type SessionStatus =
  | "scheduled"
  | "check_in"
  | "active"
  | "completed"
  | "cancelled";
export type CheckInStatus = "checked_in" | "sitting_out" | "withdrawn";
export type CheckInMethod = "qr" | "tap" | "link" | "self";
export type MatchupStatus =
  | "scheduled"
  | "in_progress"
  | "completed"
  | "forfeit"
  | "void";
export type StandingSortKey =
  | "win_pct"
  | "avg_point_diff"
  | "sessions_played"
  | "points_for"
  | "ladder_step"
  | "last_played_at"
  | "name";

/** Values the existing `league.format` column accepts. */
export type LegacyLeagueFormat =
  | "singles"
  | "doubles_fixed"
  | "squad_ab"
  | "mlp_draft"
  | "ladder";

/**
 * Error codes returned by the engine and, later, the league API. There is no
 * legacy-claim code: there are no live league users, so leagues are
 * organization-owned from the start (Cameron, Call #1).
 */
export type LeagueErrorCode =
  | "ORGANIZATION_NOT_FOUND"
  | "ORG_MANAGER_REQUIRED"
  | "LEAGUE_NOT_FOUND"
  | "LEAGUE_LOCKED"
  | "CAPACITY_REACHED"
  | "ALREADY_ON_ROSTER"
  | "ROSTER_MEMBER_NOT_FOUND"
  | "USER_NOT_FOUND"
  | "TEAM_NOT_FOUND"
  | "TEAM_FULL"
  | "DIVISION_NOT_FOUND"
  | "DIVISION_REQUIRED"
  | "SESSION_NOT_FOUND"
  | "SESSION_NOT_ACTIVE"
  | "SESSION_HAS_COMPLETED_MATCHES"
  | "CHECK_IN_TOKEN_INVALID"
  | "CHECK_IN_TOKEN_EXPIRED"
  | "NOT_ON_ROSTER"
  | "ROUND_HAS_COMPLETED_MATCHES"
  | "ROUNDS_EXHAUSTED"
  | "MATCHUP_NOT_FOUND"
  | "MATCHUP_COMPLETED"
  | "NOT_ENOUGH_PLAYERS"
  | "NOT_ENOUGH_CHECKED_IN"
  | "INVALID_SCORE"
  | "NOT_A_LADDER"
  | "NOT_ENOUGH_ELIGIBLE"
  | "SEED_CONFLICT"
  | "PLAYOFF_ALREADY_SEEDED"
  | "PLAYOFF_EVENT_LOCKED"
  | "VENUE_REQUIRED"
  | "USE_SESSION_SCHEDULER"
  | "VALIDATION_ERROR";

export type DomainResult<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      code: LeagueErrorCode;
      message: string;
      details?: Record<string, unknown>;
    };

export const ok = <T>(value: T): DomainResult<T> => ({ ok: true, value });

export const fail = <T>(
  code: LeagueErrorCode,
  message: string,
  details?: Record<string, unknown>
): DomainResult<T> =>
  details === undefined
    ? { code, message, ok: false }
    : { code, details, message, ok: false };

export interface Participant {
  userId: string;
  displayName: string;
  username?: string | null;
  teamId?: string | null;
  teamName?: string | null;
  divisionId?: string | null;
  rating?: number | null;
  /** 1 = top (league standings). */
  standingRank?: number | null;
  /** 1 = top (ladder). */
  ladderStep?: number | null;
  checkedIn: boolean;
  status?: CheckInStatus;
  /** 0 = always available. */
  availableFromRound?: number;
  /** Optional manual seed order (0 = first). */
  seedIndex?: number;
}

export interface SideSlot {
  userId: string;
  displayName: string;
  teamId?: string | null;
  teamName?: string | null;
  isSub?: boolean;
  subForUserId?: string | null;
}

export interface GeneratedMatchup {
  roundNumber: number;
  courtLabel: string | null;
  poolLabel: string | null;
  matchupType: MatchupType;
  sideA: SideSlot[];
  sideB: SideSlot[];
  sideALabel: string;
  sideBLabel: string;
}

export type ByeReason =
  /** Numbers didn't divide evenly; rotates through the group. */
  | "sit_out"
  /** Odd number of teams (or pool teams) this round. */
  | "odd_count"
  /** Ladder pod is missing a player this round. */
  | "pod_incomplete"
  /** Arrived after ladder pods were locked for the night. */
  | "not_in_pod"
  /** Opponent team is unavailable this round. */
  | "opponent_unavailable"
  /** The team's pool already finished its round robin. */
  | "pool_complete";

export interface GeneratedBye {
  roundNumber: number;
  userId: string;
  displayName: string;
  /** Set for team presets so the UI can show "Bye: Team X". */
  teamId?: string | null;
  teamName?: string | null;
  reason: ByeReason;
}

export type SeedSource = "standing" | "rating" | "seed";

export interface SessionPlanState {
  version: 1;
  preset: SessionFormat;
  matchupType: MatchupType;
  /** userIds (individual presets) or teamIds (team presets) in seed order. */
  seedOrder: string[];
  seedSource: SeedSource;
  /** up_down_ladder: locked at round 1. */
  lockedPods?: { podIndex: number; memberIds: string[] }[];
  /** pool_play: computed at round 1. */
  pools?: { poolLabel: string; teamIds: string[] }[];
  /** pairKey list (social rotate). */
  partnerHistory?: string[];
  /** pairKey list (social rotate / fixed). */
  opponentHistory?: string[];
  byesByRound?: Record<number, string[]>;
  /** Ids that played in each round; the source of `roundCounters`. */
  playedByRound?: Record<number, string[]>;
  /** participantId -> games played this session. */
  roundCounters?: Record<string, number>;
}

export interface GeneratedSessionRound {
  matchups: GeneratedMatchup[];
  byes: GeneratedBye[];
  planState: SessionPlanState;
}

/** A team resolved for one round (starters, or starters filled by subs). */
export interface ResolvedTeam {
  teamId: string;
  name: string;
  slots: SideSlot[];
  rating?: number | null;
  /** 1 = top (team standings). */
  seedRank?: number | null;
}

export interface RoundGeneratorInput {
  league: {
    id: string;
    sessionFormat: SessionFormat;
    matchupType: MatchupType;
    roundsPerNight: number;
    maxUnits: number;
    poolSize: number;
    courtLabels: string[];
  };
  roundNumber: number;
  /** 1-based; spreads fixed-team opponents across the season. */
  sessionNumber?: number;
  /** Individual presets: participants eligible for THIS round. */
  participants: Participant[];
  /** Team presets: teams resolved for this round (see `resolveTeamSide`). */
  teams?: ResolvedTeam[];
  previousState: SessionPlanState | null;
  /** Overrides the seed source picked from the data. */
  seedSource?: SeedSource;
  /** Ladder step floor, used to place newcomers into pods. */
  ladderStepFloor?: number;
  /** Session id; only jitters tie order in social rotate. */
  seed?: string;
}

export type RoundGenerator = (
  input: RoundGeneratorInput
) => DomainResult<GeneratedSessionRound>;
