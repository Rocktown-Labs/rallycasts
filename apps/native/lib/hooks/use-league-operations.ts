import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferRequestType, InferResponseType } from "hono/client";

import { readApiJson } from "@/lib/api";
import { apiClient } from "@/lib/api-client";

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
  playerCheckIn: (token: string) =>
    ["leagues", "check-in", token] as const,
  roster: (id: string, includeInactive: boolean) =>
    ["leagues", id, "roster", includeInactive] as const,
  sessions: (id: string) => ["leagues", id, "sessions"] as const,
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
