import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api-client";

import {
  LeagueApiError,
  leagueKeys,
  leagueRest,
  readLeagueJson,
} from "./use-leagues";

/**
 * Game Day, standings, playoffs (spec §7.8, slices 2A-11/12) and the park
 * league player hooks (P-6). League-scoped keys nest under
 * `leagueKeys.detail(id)` so one league-wide invalidation refreshes them all.
 *
 * Several of these routes parse their bodies or queries without a zod
 * validator, so the RPC types have no json/query slot. Those calls pass a
 * non-literal args object, as the check-in token hooks already do.
 */

const leaguesApi = apiClient.api.v1.leagues;
const leagueApi = leaguesApi[":id"];
const sessionApi = leagueApi.sessions[":sessionId"];
const matchupApi = leagueApi.matchups[":matchupId"];

export interface StandingsFilter {
  divisionId?: string | null;
  includeIneligible?: boolean;
}

export const gameDayKeys = {
  board: (id: string, code?: string) =>
    [...leagueKeys.detail(id), "board", code ?? null] as const,
  matchups: (id: string, sessionId: string) =>
    [...leagueKeys.detail(id), "matchups", sessionId] as const,
  myMatchups: (status: "done" | "open") =>
    [...leagueKeys.all, "myMatchups", status] as const,
  myMatchupsAll: () => [...leagueKeys.all, "myMatchups"] as const,
  playoffs: (id: string) => [...leagueKeys.detail(id), "playoffs"] as const,
  qualifiersPreview: (id: string, filter: QualifiersPreviewFilter) =>
    [
      ...leagueKeys.detail(id),
      "qualifiersPreview",
      filter.qualifierMode,
      filter.perPool,
      filter.divisionId ?? null,
      filter.includeIneligible,
    ] as const,
  standings: (id: string, filter: StandingsFilter = {}) =>
    [
      ...leagueKeys.detail(id),
      "standings",
      filter.divisionId ?? null,
      filter.includeIneligible ?? true,
    ] as const,
  venues: (q: string) => ["venues", "leaguePicker", q] as const,
};

const noRetryOnClientError = (failureCount: number, error: unknown) =>
  !(error instanceof LeagueApiError && error.status < 500) && failureCount < 2;

const useInvalidateLeague = (id: string) => {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: leagueKeys.detail(id) });
    queryClient.invalidateQueries({ queryKey: gameDayKeys.myMatchupsAll() });
  };
};

// ---------------------------------------------------------------------------
// Game Day (organizer)
// ---------------------------------------------------------------------------

/** Live scoring screen: short stale time, refetch when the tablet refocuses. */
export const useSessionMatchups = (id: string, sessionId: string | null) =>
  useQuery({
    enabled: id.length > 0 && Boolean(sessionId),
    queryFn: () =>
      readLeagueJson(
        sessionApi.matchups.$get({
          param: { id, sessionId: sessionId ?? "" },
        })
      ),
    queryKey: gameDayKeys.matchups(id, sessionId ?? ""),
    refetchOnWindowFocus: true,
    retry: noRetryOnClientError,
    staleTime: 5000,
  });

export interface GenerateRoundInput {
  divisionId?: string;
  replaceRound?: boolean;
  roundNumber?: number;
  sessionId: string;
  sort?: "rating" | "seed" | "standing";
}

export const useGenerateRound = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({ sessionId, ...json }: GenerateRoundInput) => {
      const args = { json, param: { id, sessionId } };
      return readLeagueJson(sessionApi.matchups.generate.$post(args));
    },
    onSuccess: invalidate,
  });
};

export const useCompleteRound = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({
      force,
      roundNumber,
      sessionId,
    }: {
      force: boolean;
      roundNumber: number;
      sessionId: string;
    }) => {
      const args = {
        json: force ? { force: true } : {},
        param: { id, roundNumber: String(roundNumber), sessionId },
      };
      return readLeagueJson(
        sessionApi.rounds[":roundNumber"].complete.$post(args)
      );
    },
    onSuccess: invalidate,
  });
};

export type ScoreInput =
  | { forfeitWinner: "a" | "b"; games?: never }
  | { forfeitWinner?: never; games: { a: number; b: number }[] };

/** Never optimistic: a matchup is only "completed" once the server says so. */
export const useScoreMatchup = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({
      matchupId,
      score,
      sessionId,
    }: {
      matchupId: string;
      score: ScoreInput;
      sessionId: string;
    }) => {
      const args = { json: score, param: { id, matchupId, sessionId } };
      return readLeagueJson(
        sessionApi.matchups[":matchupId"].score.$patch(args)
      );
    },
    onSuccess: invalidate,
  });
};

/** Deletes a pending matchup, or voids a completed one with `force`. */
export const useDeleteMatchup = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({
      force,
      matchupId,
      sessionId,
    }: {
      force: boolean;
      matchupId: string;
      sessionId: string;
    }) => {
      const args = {
        param: { id, matchupId, sessionId },
        query: force ? { force: "1" } : {},
      };
      return readLeagueJson(sessionApi.matchups[":matchupId"].$delete(args));
    },
    onSuccess: invalidate,
  });
};

// ---------------------------------------------------------------------------
// Standings & ladder
// ---------------------------------------------------------------------------

export const useStandings = (
  id: string,
  filter: StandingsFilter = {},
  code?: string
) =>
  useQuery({
    enabled: id.length > 0,
    queryFn: () => {
      const query: Record<string, string> = {};
      if (filter.divisionId) {
        query.divisionId = filter.divisionId;
      }
      if (filter.includeIneligible === false) {
        query.includeIneligible = "0";
      }
      if (code) {
        query.code = code;
      }
      const args = { param: { id }, query };
      return readLeagueJson(leagueApi.standings.$get(args));
    },
    queryKey: [...gameDayKeys.standings(id, filter), code ?? null],
    refetchOnWindowFocus: true,
    retry: noRetryOnClientError,
    staleTime: 5000,
  });

export const useRecomputeStandings = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: () =>
      readLeagueJson(leagueApi.standings.recompute.$post({ param: { id } })),
    onSuccess: invalidate,
  });
};

export const useAdjustLadderStep = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({ step, userId }: { step: number; userId: string }) =>
      readLeagueJson(
        leagueApi.standings[":userId"].step.$patch({
          json: { step },
          param: { id, userId },
        })
      ),
    onSuccess: invalidate,
  });
};

// ---------------------------------------------------------------------------
// Playoffs
// ---------------------------------------------------------------------------

export type QualifierMode = "overall" | "pool_top_n";

export interface SeedPlayoffsInput {
  courtLabels?: string[];
  divisionId?: string;
  includeIneligible?: boolean;
  name?: string;
  /** Wave 5 (A.5): top N per pool. Only sent in "pool_top_n" mode. */
  perPool?: number;
  publish?: boolean;
  qualifierMode?: QualifierMode;
  /** Field size in "overall" mode; the server ignores it per pool. */
  qualifiers?: number;
  replaceExisting?: boolean;
  startAt: string;
  venueId?: string;
}

/** Fields Wave 5 adds to the seeding response (A.5, A.6.5). */
export interface SeedPlayoffsExtras {
  announcementPostId?: string | null;
  perPool?: number;
  qualifierMode?: QualifierMode;
  qualifiers?: number;
}

export interface QualifiersPreviewFilter {
  divisionId?: string | null;
  includeIneligible: boolean;
  perPool: number;
  qualifierMode: QualifierMode;
}

export interface PoolPreviewRow {
  avgPointDiff: number;
  displayName: string;
  eligible: boolean;
  losses: number;
  pointsFor: number;
  qualifying: boolean;
  rankInPool: number;
  subjectId: string;
  winPct: number;
  wins: number;
}

/** `GET /:id/playoffs/qualifiers-preview` (A.5). */
export interface QualifiersPreview {
  perPool: number;
  pools: { poolLabel: string; rows: PoolPreviewRow[] }[];
  qualifierMode: QualifierMode;
  qualifiers: {
    displayName: string;
    poolLabel: string | null;
    rankInPool: number | null;
    representativeUserId: string | null;
    subjectId: string;
    teamId: string | null;
  }[];
  session: {
    id: string;
    poolCount: number;
    scheduledAt: string;
    weekNumber: number;
  } | null;
  totalQualifiers: number;
}

export const qualifiersPreviewPath = (
  id: string,
  filter: QualifiersPreviewFilter
) => {
  const query = new URLSearchParams({
    includeIneligible: filter.includeIneligible ? "1" : "0",
    qualifierMode: filter.qualifierMode,
  });
  if (filter.qualifierMode === "pool_top_n") {
    query.set("perPool", String(filter.perPool));
  }
  if (filter.divisionId) {
    query.set("divisionId", filter.divisionId);
  }
  return `/${encodeURIComponent(id)}/playoffs/qualifiers-preview?${query.toString()}`;
};

export const useQualifiersPreview = (
  id: string,
  filter: QualifiersPreviewFilter,
  enabled = true
) =>
  useQuery({
    enabled: enabled && id.length > 0,
    queryFn: () =>
      leagueRest<QualifiersPreview>(qualifiersPreviewPath(id, filter)),
    queryKey: gameDayKeys.qualifiersPreview(id, filter),
    retry: noRetryOnClientError,
    staleTime: 10_000,
  });

export const usePlayoff = (id: string) =>
  useQuery({
    enabled: id.length > 0,
    queryFn: () => readLeagueJson(leagueApi.playoffs.$get({ param: { id } })),
    queryKey: gameDayKeys.playoffs(id),
    retry: noRetryOnClientError,
  });

const seedPlayoffsTyped = (id: string, json: { startAt: string }) => {
  // Non-literal args, as the route's validator types don't flow through.
  const args = { json, param: { id } };
  return readLeagueJson(leagueApi.playoffs.$post(args));
};
type SeedPlayoffsResult = Awaited<ReturnType<typeof seedPlayoffsTyped>>;

export const useSeedPlayoffs = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    // Plain fetch: the Wave 5 fields (qualifierMode, perPool) are newer
    // than the typed client, and older servers ignore them.
    mutationFn: (json: SeedPlayoffsInput) =>
      leagueRest<SeedPlayoffsResult & SeedPlayoffsExtras>(
        `/${encodeURIComponent(id)}/playoffs`,
        { body: json, method: "POST" }
      ),
    onSuccess: invalidate,
  });
};

interface VenueOption {
  city: string | null;
  id: string;
  name: string;
  state: string | null;
}

/** Venue search for the playoff picker. No demo fallback: ids must be real. */
export const useVenueSearch = (q: string) =>
  useQuery({
    enabled: q.trim().length >= 2,
    queryFn: async () => {
      const body = (await readLeagueJson(
        apiClient.api.v1.venues.$get({ query: { q: q.trim() } })
      )) as { venues?: VenueOption[] };
      return (body.venues ?? []).map((venue) => ({
        city: venue.city ?? null,
        id: venue.id,
        name: venue.name,
        state: venue.state ?? null,
      }));
    },
    queryKey: gameDayKeys.venues(q.trim()),
    staleTime: 60_000,
  });

// ---------------------------------------------------------------------------
// Park leagues: players
// ---------------------------------------------------------------------------

export const useMyMatchups = (status: "done" | "open") =>
  useQuery({
    queryFn: () => {
      const args = { query: { status } };
      return readLeagueJson(leaguesApi.me.matchups.$get(args));
    },
    queryKey: gameDayKeys.myMatchups(status),
    refetchOnWindowFocus: true,
    staleTime: 15_000,
  });

/** Week-by-week board for a park league (also used to find a sessionId). */
export const useLeagueBoard = (id: string, code?: string, enabled = true) =>
  useQuery({
    enabled: enabled && id.length > 0,
    queryFn: () => {
      const args = code
        ? { param: { id }, query: { code } }
        : { param: { id } };
      return readLeagueJson(leagueApi.matchups.$get(args));
    },
    queryKey: gameDayKeys.board(id, code),
    refetchOnWindowFocus: true,
    retry: noRetryOnClientError,
    staleTime: 15_000,
  });

export const useScheduleMatchup = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({
      matchupId,
      scheduledFor,
    }: {
      matchupId: string;
      scheduledFor: number | null;
    }) => {
      const args = { json: { scheduledFor }, param: { id, matchupId } };
      return readLeagueJson(matchupApi.schedule.$patch(args));
    },
    onSuccess: invalidate,
  });
};

export const useAttachMatchupVideo = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({
      matchupId,
      videoAssetId,
    }: {
      matchupId: string;
      videoAssetId: string;
    }) => {
      const args = { json: { videoAssetId }, param: { id, matchupId } };
      return readLeagueJson(matchupApi.video.$post(args));
    },
    onSuccess: invalidate,
  });
};

export const useRemoveMatchupVideo = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: (matchupId: string) =>
      readLeagueJson(matchupApi.video.$delete({ param: { id, matchupId } })),
    onSuccess: invalidate,
  });
};

export const useDisputeMatchup = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({
      matchupId,
      reason,
    }: {
      matchupId: string;
      reason: string;
    }) => {
      const args = { json: { reason }, param: { id, matchupId } };
      return readLeagueJson(matchupApi.dispute.$post(args));
    },
    onSuccess: invalidate,
  });
};

export const useSkipWeek = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({
      undo,
      weekNumber,
    }: {
      undo: boolean;
      weekNumber: number;
    }) => {
      const args = {
        json: undo ? { undo: true } : {},
        param: { id, weekNumber: String(weekNumber) },
      };
      return readLeagueJson(leagueApi.weeks[":weekNumber"].skip.$post(args));
    },
    onSuccess: invalidate,
  });
};

export const useLeagueCheckout = (id: string) =>
  useMutation({
    /** `returnTo` is where Stripe sends the player back (keeps `?code`). */
    mutationFn: (returnTo?: string) => {
      const args = { json: returnTo ? { returnTo } : {}, param: { id } };
      return readLeagueJson(leagueApi.checkout.$post(args)) as Promise<{
        checkoutUrl: string;
      }>;
    },
  });

export const useLeaveLeague = (id: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => readLeagueJson(leagueApi.leave.$post({ param: { id } })),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: leagueKeys.all });
    },
  });
};

// ---------------------------------------------------------------------------
// Row types for components
// ---------------------------------------------------------------------------

type DataOf<T extends (...args: never[]) => { data: unknown }> = NonNullable<
  ReturnType<T>["data"]
>;

export type SessionMatchups = DataOf<typeof useSessionMatchups>;
export type GameDayMatchup =
  SessionMatchups["rounds"][number]["matchups"][number];
export type MatchupSide = GameDayMatchup["sideA"];
export type StandingsResponse = DataOf<typeof useStandings>;
export type StandingRow = StandingsResponse["standings"][number];
export type PlayoffResponse = DataOf<typeof usePlayoff>;
export type MyMatchup = DataOf<typeof useMyMatchups>["matchups"][number];
export type LeagueBoard = DataOf<typeof useLeagueBoard>;
/** Hands-off leagues answer with weekly groups; staffed ones don't. */
export type ParkBoard = Extract<LeagueBoard, { weeks: unknown }>;
export type ParkBoardWeek = ParkBoard["weeks"][number];
export const boardWeeks = (board: LeagueBoard | undefined): ParkBoardWeek[] =>
  board && "weeks" in board ? board.weeks : [];
