import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferRequestType, InferResponseType } from "hono/client";

import { readApiJson } from "@/lib/api";
import { apiClient, fetchWithSessionCookies } from "@/lib/api-client";

/**
 * Organizer roster, schedule and check-in hooks (Phase 2A-09 and 2A-10).
 * Mirrors the web hooks in apps/web/src/lib/hooks/use-league-operations.ts.
 * Every key sits under ["leagues", id] so one league-wide invalidation
 * refreshes all of them.
 */

export type CheckInSort = "standing" | "rating" | "name";

const leagueApi = apiClient.api.v1.leagues[":id"];
const sessionApi = leagueApi.sessions[":sessionId"];
const checkInApi = apiClient.api.v1.leagues["check-in"][":token"];

export const leagueOpsKeys = {
  checkInToken: (id: string, sessionId: string) =>
    ["leagues", id, "checkInToken", sessionId] as const,
  checkIns: (id: string, sessionId: string, sort: CheckInSort) =>
    ["leagues", id, "checkIns", sessionId, sort] as const,
  checkInsAll: (id: string, sessionId: string) =>
    ["leagues", id, "checkIns", sessionId] as const,
  divisions: (id: string) => ["leagues", id, "divisions"] as const,
  matchups: (id: string, sessionId: string) =>
    ["leagues", id, "matchups", sessionId] as const,
  myMatchups: (status?: "done" | "open") =>
    ["leagues", "me", "matchups", status ?? "all"] as const,
  playerCheckIn: (token: string) =>
    ["leagues", "check-in", token] as const,
  playoffs: (id: string) => ["leagues", id, "playoffs"] as const,
  roster: (id: string, includeInactive: boolean) =>
    ["leagues", id, "roster", includeInactive] as const,
  sessions: (id: string) => ["leagues", id, "sessions"] as const,
  standings: (id: string, divisionId: string | null, includeIneligible: boolean) =>
    ["leagues", id, "standings", divisionId ?? "all", includeIneligible] as const,
};

const useInvalidateLeague = (id: string) => {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["leagues", id] });
};

/** Never retry a 4xx: the same request would fail the same way. */
const noRetryOnClientError = (failureCount: number, error: unknown) =>
  !(error && typeof error === "object" && "status" in error &&
    typeof error.status === "number" && error.status < 500) &&
  failureCount < 2;

// ---------------------------------------------------------------------------
// Response types (success bodies, straight from the Hono RPC client)
// ---------------------------------------------------------------------------

export type RosterResponse = InferResponseType<
  typeof leagueApi.roster.$get,
  200
>;
export type RosterMember = RosterResponse["members"][number];
export type LeagueTeam = RosterResponse["teams"][number];
export type DivisionsResponse = InferResponseType<
  typeof leagueApi.divisions.$get,
  200
>;
export type LeagueDivision = DivisionsResponse["divisions"][number];
export type SessionsResponse = InferResponseType<
  typeof leagueApi.sessions.$get,
  200
>;
export type LeagueSession = SessionsResponse["sessions"][number];
export type CheckInDesk = InferResponseType<
  (typeof sessionApi)["check-ins"]["$get"],
  200
>;
export type DeskParticipant = CheckInDesk["participants"][number];
export type PlayerCheckInDetail = InferResponseType<
  typeof checkInApi.$get,
  200
>;
export interface CheckInTokenBody {
  expiresAt: string | null;
  opensAt: string | null;
  path: string;
  token: string | null;
}

// ---------------------------------------------------------------------------
// Request types
// ---------------------------------------------------------------------------

export type CreateDivisionInput = InferRequestType<
  typeof leagueApi.divisions.$post
>["json"];
export type UpdateDivisionInput = InferRequestType<
  (typeof leagueApi.divisions)[":divisionId"]["$patch"]
>["json"];
export type AddRosterInput = InferRequestType<
  typeof leagueApi.roster.$post
>["json"];
export type UpdateRosterInput = InferRequestType<
  (typeof leagueApi.roster)[":memberId"]["$patch"]
>["json"];
export type CreateTeamInput = InferRequestType<
  typeof leagueApi.teams.$post
>["json"];
export type UpdateTeamInput = InferRequestType<
  (typeof leagueApi.teams)[":teamId"]["$patch"]
>["json"];
type TeamApi = (typeof leagueApi.teams)[":teamId"];
export type TeamMemberInput = InferRequestType<
  TeamApi["members"]["$post"]
>["json"];
export type TeamSubInput = InferRequestType<TeamApi["subs"]["$post"]>["json"];
export type CreateSessionInput = InferRequestType<
  typeof leagueApi.sessions.$post
>["json"];
export type GenerateSessionsInput = InferRequestType<
  typeof leagueApi.sessions.generate.$post
>["json"];
export type UpdateSessionInput = InferRequestType<
  (typeof sessionApi)["$patch"]
>["json"];
export type DeskUpdateInput = InferRequestType<
  (typeof sessionApi)["check-ins"][":userId"]["$patch"]
>["json"];

// ---------------------------------------------------------------------------
// Divisions
// ---------------------------------------------------------------------------

export const useLeagueDivisions = (id: string) =>
  useQuery({
    enabled: id.length > 0,
    queryFn: () =>
      readApiJson<DivisionsResponse>(
        leagueApi.divisions.$get({ param: { id } })
      ),
    queryKey: leagueOpsKeys.divisions(id),
    staleTime: 30_000,
  });

export const useCreateDivision = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: (json: CreateDivisionInput) =>
      readApiJson(leagueApi.divisions.$post({ json, param: { id } })),
    onSuccess: invalidate,
  });
};

export const useUpdateDivision = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({
      divisionId,
      json,
    }: {
      divisionId: string;
      json: UpdateDivisionInput;
    }) =>
      readApiJson(
        leagueApi.divisions[":divisionId"].$patch({
          json,
          param: { divisionId, id },
        })
      ),
    onSuccess: invalidate,
  });
};

export const useDeleteDivision = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: (divisionId: string) =>
      readApiJson(
        leagueApi.divisions[":divisionId"].$delete({
          param: { divisionId, id },
        })
      ),
    onSuccess: invalidate,
  });
};

// ---------------------------------------------------------------------------
// Roster
// ---------------------------------------------------------------------------

export const useLeagueRoster = (id: string, includeInactive = false) =>
  useQuery({
    enabled: id.length > 0,
    queryFn: () =>
      readApiJson<RosterResponse>(
        leagueApi.roster.$get({
          param: { id },
          query: includeInactive ? { includeInactive: "1" } : {},
        })
      ),
    queryKey: leagueOpsKeys.roster(id, includeInactive),
    staleTime: 30_000,
  });

export const useAddRosterMember = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: (json: AddRosterInput) =>
      readApiJson(leagueApi.roster.$post({ json, param: { id } })),
    onSuccess: invalidate,
  });
};

export const useUpdateRosterMember = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({
      json,
      memberId,
    }: {
      json: UpdateRosterInput;
      memberId: string;
    }) =>
      readApiJson(
        leagueApi.roster[":memberId"].$patch({
          json,
          param: { id, memberId },
        })
      ),
    onSuccess: invalidate,
  });
};

export const useRemoveRosterMember = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: (memberId: string) =>
      readApiJson<{ deactivated: boolean; deleted: boolean }>(
        leagueApi.roster[":memberId"].$delete({ param: { id, memberId } })
      ),
    onSuccess: invalidate,
  });
};

// ---------------------------------------------------------------------------
// Teams and subs
// ---------------------------------------------------------------------------

export const useCreateTeam = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: (json: CreateTeamInput) =>
      readApiJson(leagueApi.teams.$post({ json, param: { id } })),
    onSuccess: invalidate,
  });
};

export const useUpdateTeam = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({ json, teamId }: { json: UpdateTeamInput; teamId: string }) =>
      readApiJson(
        leagueApi.teams[":teamId"].$patch({ json, param: { id, teamId } })
      ),
    onSuccess: invalidate,
  });
};

export const useDeleteTeam = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: (teamId: string) =>
      readApiJson<{ deactivated: boolean; deleted: boolean }>(
        leagueApi.teams[":teamId"].$delete({
          param: { id, teamId },
          query: {},
        })
      ),
    onSuccess: invalidate,
  });
};

export const useAddTeamMember = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({ json, teamId }: { json: TeamMemberInput; teamId: string }) =>
      readApiJson(
        leagueApi.teams[":teamId"].members.$post({
          json,
          param: { id, teamId },
        })
      ),
    onSuccess: invalidate,
  });
};

export const useRemoveTeamMember = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({ teamId, userId }: { teamId: string; userId: string }) =>
      readApiJson(
        leagueApi.teams[":teamId"].members[":userId"].$delete({
          param: { id, teamId, userId },
        })
      ),
    onSuccess: invalidate,
  });
};

export const useAddSub = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({ json, teamId }: { json: TeamSubInput; teamId: string }) =>
      readApiJson(
        leagueApi.teams[":teamId"].subs.$post({ json, param: { id, teamId } })
      ),
    onSuccess: invalidate,
  });
};

export const useRemoveSub = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({ teamId, userId }: { teamId: string; userId: string }) =>
      readApiJson(
        leagueApi.teams[":teamId"].subs[":userId"].$delete({
          param: { id, teamId, userId },
        })
      ),
    onSuccess: invalidate,
  });
};

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export const useLeagueSessions = (id: string) =>
  useQuery({
    enabled: id.length > 0,
    queryFn: () =>
      readApiJson<SessionsResponse>(
        leagueApi.sessions.$get({ param: { id }, query: {} })
      ),
    queryKey: leagueOpsKeys.sessions(id),
    staleTime: 5000,
  });

export const useCreateSession = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: (json: CreateSessionInput) =>
      readApiJson(leagueApi.sessions.$post({ json, param: { id } })),
    onSuccess: invalidate,
  });
};

export const useGenerateSessions = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: (json: GenerateSessionsInput) =>
      readApiJson<{
        sessions: LeagueSession[];
        skipped: { date: string; reason: "EXISTS"; scheduledAt: string }[];
      }>(leagueApi.sessions.generate.$post({ json, param: { id } })),
    onSuccess: invalidate,
  });
};

export const useUpdateSession = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({
      json,
      sessionId,
    }: {
      json: UpdateSessionInput;
      sessionId: string;
    }) => readApiJson(sessionApi.$patch({ json, param: { id, sessionId } })),
    onSuccess: invalidate,
  });
};

export const useDeleteSession = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: (sessionId: string) =>
      readApiJson(sessionApi.$delete({ param: { id, sessionId } })),
    onSuccess: invalidate,
  });
};

export const useStartSession = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: (sessionId: string) =>
      readApiJson(sessionApi.start.$post({ param: { id, sessionId } })),
    onSuccess: invalidate,
  });
};

export const useEndSession = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({ force, sessionId }: { force: boolean; sessionId: string }) =>
      readApiJson(
        sessionApi[":action{complete|end}"].$post({
          param: { action: "end", id, sessionId },
          query: force ? { force: "1" } : {},
        })
      ),
    onSuccess: invalidate,
  });
};

// ---------------------------------------------------------------------------
// Check-in token (QR)
// ---------------------------------------------------------------------------

const requestCheckInToken = (id: string, sessionId: string, rotate: boolean) => {
  // The token route parses its body leniently (no zod validator), so the RPC
  // type has no json slot. A non-literal args object skips the excess-property
  // check while still sending the body.
  const args = { json: { rotate }, param: { id, sessionId } };
  return readApiJson<CheckInTokenBody>(
    sessionApi["check-in-token"].$post(args)
  );
};

/**
 * The session list only says whether a token is live, never the token itself.
 * POST without `rotate` returns the live token unchanged, so it also reads it.
 */
export const useCheckInTokenForSession = (
  id: string,
  sessionId: string | null,
  active: boolean
) =>
  useQuery({
    enabled: Boolean(sessionId) && active,
    queryFn: () => requestCheckInToken(id, sessionId ?? "", false),
    queryKey: leagueOpsKeys.checkInToken(id, sessionId ?? ""),
    retry: noRetryOnClientError,
    staleTime: 0,
  });

export const useIssueCheckInToken = (id: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      rotate,
      sessionId,
    }: {
      rotate: boolean;
      sessionId: string;
    }) => requestCheckInToken(id, sessionId, rotate),
    onSuccess: (body, { sessionId }) => {
      queryClient.setQueryData(leagueOpsKeys.checkInToken(id, sessionId), body);
      queryClient.invalidateQueries({ queryKey: leagueOpsKeys.sessions(id) });
    },
  });
};

export const useRevokeCheckInToken = (id: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) =>
      readApiJson(
        sessionApi["check-in-token"].$delete({ param: { id, sessionId } })
      ),
    onSuccess: (_body, sessionId) => {
      // Drop the cached token first so the QR card can't re-read (and re-issue)
      // a token in the gap before the sessions refetch lands.
      queryClient.removeQueries({
        queryKey: leagueOpsKeys.checkInToken(id, sessionId),
      });
      queryClient.invalidateQueries({ queryKey: leagueOpsKeys.sessions(id) });
    },
  });
};

// ---------------------------------------------------------------------------
// Check-in desk
// ---------------------------------------------------------------------------

export const useLeagueCheckIns = (
  id: string,
  sessionId: string | null,
  sort: CheckInSort,
  live = false
) =>
  useQuery({
    enabled: Boolean(sessionId),
    queryFn: () =>
      readApiJson<CheckInDesk>(
        sessionApi["check-ins"].$get({
          param: { id, sessionId: sessionId ?? "" },
          query: { sort },
        })
      ),
    queryKey: leagueOpsKeys.checkIns(id, sessionId ?? "", sort),
    // The desk polls while players are arriving.
    refetchInterval: live ? 10_000 : false,
    staleTime: 5000,
  });

const useInvalidateDesk = (id: string) => {
  const queryClient = useQueryClient();
  return (sessionId: string) => {
    queryClient.invalidateQueries({
      queryKey: leagueOpsKeys.checkInsAll(id, sessionId),
    });
    queryClient.invalidateQueries({ queryKey: leagueOpsKeys.sessions(id) });
  };
};

export const useTapCheckIn = (id: string) => {
  const invalidate = useInvalidateDesk(id);
  return useMutation({
    mutationFn: ({
      sessionId,
      ...json
    }: {
      late?: boolean;
      sessionId: string;
      status?: "checked_in" | "sitting_out";
      userId: string;
    }) =>
      readApiJson(
        sessionApi["check-ins"].$post({ json, param: { id, sessionId } })
      ),
    onSettled: (_data, _error, { sessionId }) => invalidate(sessionId),
  });
};

export const useUpdateCheckIn = (id: string) => {
  const invalidate = useInvalidateDesk(id);
  return useMutation({
    mutationFn: ({
      json,
      sessionId,
      userId,
    }: {
      json: DeskUpdateInput;
      sessionId: string;
      userId: string;
    }) =>
      readApiJson(
        sessionApi["check-ins"][":userId"].$patch({
          json,
          param: { id, sessionId, userId },
        })
      ),
    onSettled: (_data, _error, { sessionId }) => invalidate(sessionId),
  });
};

export const useWithdrawCheckIn = (id: string) => {
  const invalidate = useInvalidateDesk(id);
  return useMutation({
    mutationFn: ({ sessionId, userId }: { sessionId: string; userId: string }) =>
      readApiJson(
        sessionApi["check-ins"][":userId"].$delete({
          param: { id, sessionId, userId },
        })
      ),
    onSettled: (_data, _error, { sessionId }) => invalidate(sessionId),
  });
};

// ---------------------------------------------------------------------------
// Player check-in by QR or link
// ---------------------------------------------------------------------------

export const usePlayerCheckIn = (token: string) =>
  useQuery({
    enabled: token.length > 0,
    queryFn: () =>
      readApiJson<PlayerCheckInDetail>(checkInApi.$get({ param: { token } })),
    queryKey: leagueOpsKeys.playerCheckIn(token),
    retry: noRetryOnClientError,
  });

export const useSubmitPlayerCheckIn = (token: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (source: "link" | "qr") => {
      // Lenient body parse on the server, so no typed json slot here either.
      const args = { json: { source }, param: { token } };
      return readApiJson(checkInApi.$post(args));
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: leagueOpsKeys.playerCheckIn(token),
      }),
  });
};

// ---------------------------------------------------------------------------
// Game day matchups, scoring, standings & ladder steps (Phase 2A-11)
// ---------------------------------------------------------------------------

export type SessionMatchupsResponse = InferResponseType<
  (typeof sessionApi)["matchups"]["$get"],
  200
>;
export type SessionRoundMatchup =
  SessionMatchupsResponse["rounds"][number]["matchups"][number];
export type LeagueStandingsResponse = InferResponseType<
  (typeof leagueApi)["standings"]["$get"],
  200
>;
export type LeagueStandingRow = LeagueStandingsResponse["standings"][number];
export type PlayoffSummaryResponse = InferResponseType<
  (typeof leagueApi)["playoffs"]["$get"],
  200
>;
export type MyMatchupsResponse = InferResponseType<
  (typeof apiClient.api.v1.leagues.me.matchups)["$get"],
  200
>;
export type PlayerMatchupItem = MyMatchupsResponse["matchups"][number];

export interface AutonomousWeekGroup {
  dueAt: string | null;
  matchups: Omit<PlayerMatchupItem, "leagueId" | "leagueName">[];
  sessionId: string | null;
  status: string | null;
  weekNumber: number;
}

export const useSessionMatchups = (
  id: string,
  sessionId: string | null,
  live = false
) =>
  useQuery({
    enabled: Boolean(id && sessionId),
    queryFn: () =>
      readApiJson<SessionMatchupsResponse>(
        sessionApi.matchups.$get({
          param: { id, sessionId: sessionId ?? "" },
        })
      ),
    queryKey: leagueOpsKeys.matchups(id, sessionId ?? ""),
    refetchInterval: live ? 10_000 : false,
    staleTime: 5000,
  });

export interface GenerateMatchupsInput {
  divisionId?: string;
  matchupType?: "doubles" | "singles";
  overrideRounds?: boolean;
  poolSize?: number;
  replaceRound?: boolean;
  roundNumber?: number;
  sessionId: string;
  sort?: "rating" | "seed" | "standing";
}

export interface ScoreMatchupInput {
  forfeitWinner?: "a" | "b";
  games?: { a: number; b: number }[];
  matchupId: string;
  sessionId: string;
}

export interface SeedPlayoffsInput {
  courtLabels?: string[];
  divisionId?: string;
  includeIneligible?: boolean;
  name?: string;
  publish?: boolean;
  qualifiers?: number;
  replaceExisting?: boolean;
  startAt: string;
  venueId?: string;
}

export const useGenerateMatchups = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({ sessionId, ...json }: GenerateMatchupsInput) => {
      const url = sessionApi.matchups.generate.$url({
        param: { id, sessionId },
      });
      return readApiJson<{
        byes?: { displayName?: string; teamName?: string | null }[];
      }>(
        fetchWithSessionCookies(url.toString(), {
          body: JSON.stringify(json),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        })
      );
    },
    onSettled: () => invalidate(),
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
      force?: boolean;
      roundNumber: number;
      sessionId: string;
    }) => {
      const url = sessionApi.rounds[":roundNumber"].complete.$url({
        param: { id, roundNumber: String(roundNumber), sessionId },
      });
      return readApiJson(
        fetchWithSessionCookies(url.toString(), {
          body: JSON.stringify({ force }),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        })
      );
    },
    onSettled: () => invalidate(),
  });
};

export const useScoreMatchup = (id: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ matchupId, sessionId, ...json }: ScoreMatchupInput) => {
      const url = sessionApi.matchups[":matchupId"].score.$url({
        param: { id, matchupId, sessionId },
      });
      return readApiJson(
        fetchWithSessionCookies(url.toString(), {
          body: JSON.stringify(json),
          headers: { "Content-Type": "application/json" },
          method: "PATCH",
        })
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["leagues", id] });
      await queryClient.invalidateQueries({ queryKey: ["leagues", "public", id] });
      await queryClient.invalidateQueries({ queryKey: ["leagues", "me"] });
    },
  });
};

export const useDeleteOrVoidMatchup = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({
      force,
      matchupId,
      sessionId,
    }: {
      force?: boolean;
      matchupId: string;
      sessionId: string;
    }) => {
      const url = sessionApi.matchups[":matchupId"].$url({
        param: { id, matchupId, sessionId },
      });
      if (force) {
        url.searchParams.set("force", "1");
      }
      return readApiJson(
        fetchWithSessionCookies(url.toString(), {
          method: "DELETE",
        })
      );
    },
    onSettled: () => invalidate(),
  });
};

export const useLeagueStandingsView = (
  id: string,
  options: { divisionId?: string | null; includeIneligible?: boolean } = {}
) =>
  useQuery({
    enabled: id.length > 0,
    queryFn: () => {
      const url = leagueApi.standings.$url({ param: { id } });
      if (options.divisionId) {
        url.searchParams.set("divisionId", options.divisionId);
      }
      if (options.includeIneligible === false) {
        url.searchParams.set("includeIneligible", "0");
      }
      return readApiJson<LeagueStandingsResponse>(
        fetchWithSessionCookies(url.toString())
      );
    },
    queryKey: leagueOpsKeys.standings(
      id,
      options.divisionId ?? null,
      options.includeIneligible !== false
    ),
    staleTime: 10_000,
  });

export const useRecomputeStandings = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: () =>
      readApiJson(leagueApi.standings.recompute.$post({ param: { id } })),
    onSettled: () => invalidate(),
  });
};

export const useAdjustLadderStep = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({ step, userId }: { step: number; userId: string }) =>
      readApiJson(
        leagueApi.standings[":userId"].step.$patch({
          json: { step },
          param: { id, userId },
        })
      ),
    onSettled: () => invalidate(),
  });
};

// ---------------------------------------------------------------------------
// Playoffs (Phase 2A-12)
// ---------------------------------------------------------------------------

export const usePlayoffs = (id: string) =>
  useQuery({
    enabled: id.length > 0,
    queryFn: () =>
      readApiJson<PlayoffSummaryResponse>(
        leagueApi.playoffs.$get({ param: { id } })
      ),
    queryKey: leagueOpsKeys.playoffs(id),
  });

export const useSeedPlayoffs = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: (json: SeedPlayoffsInput) => {
      const url = leagueApi.playoffs.$url({ param: { id } });
      return readApiJson<{
        bracket: { matchesCount: number; rounds: number };
        event: { id: string } | null;
      }>(
        fetchWithSessionCookies(url.toString(), {
          body: JSON.stringify(json),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        })
      );
    },
    onSettled: () => invalidate(),
  });
};

// ---------------------------------------------------------------------------
// Autonomous Park Leagues (Park P-7)
// ---------------------------------------------------------------------------

export const useMyMatchups = (status?: "done" | "open", enabled = true) =>
  useQuery({
    enabled,
    queryFn: () => {
      const url = apiClient.api.v1.leagues.me.matchups.$url();
      if (status) {
        url.searchParams.set("status", status);
      }
      return readApiJson<MyMatchupsResponse>(
        fetchWithSessionCookies(url.toString())
      );
    },
    queryKey: leagueOpsKeys.myMatchups(status),
    staleTime: 10_000,
  });

export const useAutonomousLeagueMatchups = (id: string, code?: string) =>
  useQuery({
    enabled: id.length > 0,
    queryFn: () => {
      const url = leagueApi.matchups.$url({ param: { id } });
      if (code) {
        url.searchParams.set("code", code);
      }
      return readApiJson<{
        matchups: Omit<PlayerMatchupItem, "leagueId" | "leagueName">[];
        weeks?: AutonomousWeekGroup[];
      }>(fetchWithSessionCookies(url.toString()));
    },
    queryKey: ["leagues", id, "autonomous-matchups", code ?? null],
    staleTime: 10_000,
  });

export const useScheduleMatchup = (id: string, matchupId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (scheduledFor: number | null) => {
      const url = leagueApi.matchups[":matchupId"].schedule.$url({
        param: { id, matchupId },
      });
      return readApiJson(
        fetchWithSessionCookies(url.toString(), {
          body: JSON.stringify({ scheduledFor }),
          headers: { "Content-Type": "application/json" },
          method: "PATCH",
        })
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["leagues", id] });
      await queryClient.invalidateQueries({ queryKey: ["leagues", "public", id] });
      await queryClient.invalidateQueries({ queryKey: ["leagues", "me"] });
    },
  });
};

export const useAttachMatchupVideo = (id: string, matchupId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (json: { castingJobId?: string; videoAssetId?: string }) => {
      const url = leagueApi.matchups[":matchupId"].video.$url({
        param: { id, matchupId },
      });
      return readApiJson(
        fetchWithSessionCookies(url.toString(), {
          body: JSON.stringify(json),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        })
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["leagues", id] });
      await queryClient.invalidateQueries({ queryKey: ["leagues", "public", id] });
      await queryClient.invalidateQueries({ queryKey: ["leagues", "me"] });
    },
  });
};

export const useRemoveMatchupVideo = (id: string, matchupId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => {
      const url = leagueApi.matchups[":matchupId"].video.$url({
        param: { id, matchupId },
      });
      return readApiJson(
        fetchWithSessionCookies(url.toString(), { method: "DELETE" })
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["leagues", id] });
      await queryClient.invalidateQueries({ queryKey: ["leagues", "public", id] });
      await queryClient.invalidateQueries({ queryKey: ["leagues", "me"] });
    },
  });
};

export const useDisputeMatchup = (id: string, matchupId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (reason: string) => {
      const url = leagueApi.matchups[":matchupId"].dispute.$url({
        param: { id, matchupId },
      });
      return readApiJson(
        fetchWithSessionCookies(url.toString(), {
          body: JSON.stringify({ reason }),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        })
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["leagues", id] });
      await queryClient.invalidateQueries({ queryKey: ["leagues", "public", id] });
      await queryClient.invalidateQueries({ queryKey: ["leagues", "me"] });
    },
  });
};

export const useSkipWeek = (id: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ undo, weekNumber }: { undo?: boolean; weekNumber: number }) => {
      const url = leagueApi.weeks[":weekNumber"].skip.$url({
        param: { id, weekNumber: String(weekNumber) },
      });
      return readApiJson<{
        skipped: boolean;
        undid: boolean;
        weekNumber: number;
      }>(
        fetchWithSessionCookies(url.toString(), {
          body: JSON.stringify({ undo }),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        })
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["leagues", id] });
      await queryClient.invalidateQueries({ queryKey: ["leagues", "public", id] });
      await queryClient.invalidateQueries({ queryKey: ["leagues", "me"] });
    },
  });
};

export const useLeagueCheckout = (id: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (returnTo?: string) => {
      const url = leagueApi.checkout.$url({ param: { id } });
      return readApiJson<{ checkoutUrl: string }>(
        fetchWithSessionCookies(url.toString(), {
          body: JSON.stringify(returnTo ? { returnTo } : {}),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        })
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["leagues", id] });
      await queryClient.invalidateQueries({ queryKey: ["leagues", "public", id] });
    },
  });
};

export const useLeaveLeague = (id: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => {
      const url = leagueApi.leave.$url({ param: { id } });
      return readApiJson<{ left: boolean; refunded?: boolean }>(
        fetchWithSessionCookies(url.toString(), { method: "POST" })
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["leagues"] });
      await queryClient.invalidateQueries({ queryKey: ["leagues", id] });
      await queryClient.invalidateQueries({ queryKey: ["leagues", "public", id] });
    },
  });
};
