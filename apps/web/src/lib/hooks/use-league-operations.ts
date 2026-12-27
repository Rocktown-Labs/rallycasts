import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferRequestType } from "hono/client";

import { apiClient } from "@/lib/api-client";

import {
  LeagueApiError,
  leagueApiUrl,
  leagueKeys,
  readLeagueJson,
  toLeagueApiError,
} from "./use-leagues";

/**
 * Organizer roster, schedule and check-in hooks (spec §7.8, slices 2A-09 and
 * 2A-10). Every key nests under `leagueKeys.detail(id)` so a league-wide
 * invalidation refreshes them all.
 */

export type CheckInSort = "standing" | "rating" | "name";

const leagueApi = apiClient.api.v1.leagues[":id"];
const sessionApi = leagueApi.sessions[":sessionId"];

export const leagueOpsKeys = {
  checkInToken: (id: string, sessionId: string) =>
    [...leagueKeys.detail(id), "checkInToken", sessionId] as const,
  checkIns: (id: string, sessionId: string, sort: CheckInSort) =>
    [...leagueKeys.detail(id), "checkIns", sessionId, sort] as const,
  checkInsAll: (id: string, sessionId: string) =>
    [...leagueKeys.detail(id), "checkIns", sessionId] as const,
  divisions: (id: string) => [...leagueKeys.detail(id), "divisions"] as const,
  playerCheckIn: (token: string) =>
    [...leagueKeys.all, "checkInToken", token] as const,
  roster: (id: string, includeInactive: boolean) =>
    [...leagueKeys.detail(id), "roster", includeInactive] as const,
  sessions: (id: string) => [...leagueKeys.detail(id), "sessions"] as const,
};

/** Refreshes everything under one league after a write. */
const useInvalidateLeague = (id: string) => {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: leagueKeys.detail(id) });
};

const noRetryOnClientError = (failureCount: number, error: unknown) =>
  !(error instanceof LeagueApiError && error.status < 500) && failureCount < 2;

// ---------------------------------------------------------------------------
// Divisions
// ---------------------------------------------------------------------------

export type CreateDivisionInput = InferRequestType<
  typeof leagueApi.divisions.$post
>["json"];
export type UpdateDivisionInput = InferRequestType<
  (typeof leagueApi.divisions)[":divisionId"]["$patch"]
>["json"];

export const useLeagueDivisions = (id: string) =>
  useQuery({
    enabled: id.length > 0,
    queryFn: () => readLeagueJson(leagueApi.divisions.$get({ param: { id } })),
    queryKey: leagueOpsKeys.divisions(id),
    staleTime: 30_000,
  });

export const useCreateDivision = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: (json: CreateDivisionInput) =>
      readLeagueJson(leagueApi.divisions.$post({ json, param: { id } })),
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
      readLeagueJson(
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
      readLeagueJson(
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

export type AddRosterInput = InferRequestType<
  typeof leagueApi.roster.$post
>["json"];
export type UpdateRosterInput = InferRequestType<
  (typeof leagueApi.roster)[":memberId"]["$patch"]
>["json"];

export const useLeagueRoster = (id: string, includeInactive = false) =>
  useQuery({
    enabled: id.length > 0,
    queryFn: () =>
      readLeagueJson(
        leagueApi.roster.$get({
          param: { id },
          query: includeInactive ? { includeInactive: "1" } : {},
        })
      ),
    queryKey: leagueOpsKeys.roster(id, includeInactive),
    staleTime: 30_000,
  });

export const rosterCsvPath = (id: string, includeInactive: boolean) =>
  `/${encodeURIComponent(id)}/roster.csv${includeInactive ? "?includeInactive=1" : ""}`;

const saveBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  // A detached anchor still downloads in current browsers.
  link.click();
  // Revoke after the click hands the URL to the download.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

/** Manager-only roster export (A.7). Downloads the CSV the server builds. */
export const useDownloadRosterCsv = (id: string) =>
  useMutation({
    mutationFn: async (includeInactive: boolean) => {
      const response = await fetch(
        leagueApiUrl(rosterCsvPath(id, includeInactive)),
        { credentials: "include" }
      );
      if (!response.ok) {
        throw await toLeagueApiError(response);
      }
      saveBlob(await response.blob(), `roster-${id}.csv`);
    },
  });

export const useAddRosterMember = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: (json: AddRosterInput) =>
      readLeagueJson(leagueApi.roster.$post({ json, param: { id } })),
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
      readLeagueJson(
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
      readLeagueJson(
        leagueApi.roster[":memberId"].$delete({ param: { id, memberId } })
      ),
    onSuccess: invalidate,
  });
};

// ---------------------------------------------------------------------------
// Teams & subs
// ---------------------------------------------------------------------------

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

export const useCreateTeam = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: (json: CreateTeamInput) =>
      readLeagueJson(leagueApi.teams.$post({ json, param: { id } })),
    onSuccess: invalidate,
  });
};

export const useUpdateTeam = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({ json, teamId }: { json: UpdateTeamInput; teamId: string }) =>
      readLeagueJson(
        leagueApi.teams[":teamId"].$patch({ json, param: { id, teamId } })
      ),
    onSuccess: invalidate,
  });
};

export const useDeleteTeam = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: (teamId: string) =>
      readLeagueJson(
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
      readLeagueJson(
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
      readLeagueJson(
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
      readLeagueJson(
        leagueApi.teams[":teamId"].subs.$post({ json, param: { id, teamId } })
      ),
    onSuccess: invalidate,
  });
};

export const useRemoveSub = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: ({ teamId, userId }: { teamId: string; userId: string }) =>
      readLeagueJson(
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

export type CreateSessionInput = InferRequestType<
  typeof leagueApi.sessions.$post
>["json"];
export type GenerateSessionsInput = InferRequestType<
  typeof leagueApi.sessions.generate.$post
>["json"];
export type UpdateSessionInput = InferRequestType<
  (typeof sessionApi)["$patch"]
>["json"];

export const useLeagueSessions = (id: string) =>
  useQuery({
    enabled: id.length > 0,
    queryFn: () =>
      readLeagueJson(leagueApi.sessions.$get({ param: { id }, query: {} })),
    queryKey: leagueOpsKeys.sessions(id),
    refetchOnWindowFocus: true,
    staleTime: 5000,
  });

export const useCreateSession = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: (json: CreateSessionInput) =>
      readLeagueJson(leagueApi.sessions.$post({ json, param: { id } })),
    onSuccess: invalidate,
  });
};

export const useGenerateSessions = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: (json: GenerateSessionsInput) =>
      readLeagueJson(
        leagueApi.sessions.generate.$post({ json, param: { id } })
      ),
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
    }) => readLeagueJson(sessionApi.$patch({ json, param: { id, sessionId } })),
    onSuccess: invalidate,
  });
};

export const useDeleteSession = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  return useMutation({
    mutationFn: (sessionId: string) =>
      readLeagueJson(sessionApi.$delete({ param: { id, sessionId } })),
    onSuccess: invalidate,
  });
};

export const useStartSession = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) =>
      readLeagueJson(sessionApi.start.$post({ param: { id, sessionId } })),
    onSuccess: () => {
      invalidate();
      // Starting the first night can flip the league to active.
      queryClient.invalidateQueries({ queryKey: leagueKeys.mine() });
    },
  });
};

export const useEndSession = (id: string) => {
  const invalidate = useInvalidateLeague(id);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ force, sessionId }: { force: boolean; sessionId: string }) =>
      readLeagueJson(
        sessionApi[":action{complete|end}"].$post({
          param: { action: "end", id, sessionId },
          query: force ? { force: "1" } : {},
        })
      ),
    onSuccess: () => {
      invalidate();
      queryClient.invalidateQueries({ queryKey: leagueKeys.mine() });
    },
  });
};

// ---------------------------------------------------------------------------
// Check-in token (QR)
// ---------------------------------------------------------------------------

interface CheckInTokenBody {
  expiresAt: string | null;
  opensAt: string | null;
  path: string;
  token: string | null;
}

const requestCheckInToken = (
  id: string,
  sessionId: string,
  rotate: boolean
) => {
  // The token route parses its body leniently (no zod validator), so the RPC
  // type has no json slot; pass it through a non-literal args object.
  const args = { json: { rotate }, param: { id, sessionId } };
  return readLeagueJson(
    sessionApi["check-in-token"].$post(args)
  ) as Promise<CheckInTokenBody>;
};

/**
 * The session list only says whether a token is live, never the token
 * itself. POST without `rotate` hands back the live token unchanged, so it
 * doubles as the read when `active` is true.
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
    // Fresh until the token itself expires, then re-read on next use.
    staleTime: (query) => {
      const expiresAt = query.state.data?.expiresAt;
      return expiresAt ? Math.max(0, Date.parse(expiresAt) - Date.now()) : 0;
    },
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
      readLeagueJson(
        sessionApi["check-in-token"].$delete({ param: { id, sessionId } })
      ),
    onSuccess: (_body, sessionId) => {
      // Mark the token off before dropping it, so the still-mounted QR card
      // doesn't re-read (and so re-issue) a token in the gap before the
      // sessions refetch lands.
      queryClient.setQueryData(
        leagueOpsKeys.sessions(id),
        (previous: LeagueSessionsResponse | undefined) =>
          previous && {
            ...previous,
            sessions: previous.sessions.map((session) =>
              session.id === sessionId
                ? { ...session, checkInTokenActive: false }
                : session
            ),
          }
      );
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

type DeskApi = (typeof sessionApi)["check-ins"];
export type DeskUpdateInput = InferRequestType<
  DeskApi[":userId"]["$patch"]
>["json"];

export const useLeagueCheckIns = (
  id: string,
  sessionId: string | null,
  sort: CheckInSort,
  live = false
) =>
  useQuery({
    enabled: Boolean(sessionId),
    queryFn: () =>
      readLeagueJson(
        sessionApi["check-ins"].$get({
          param: { id, sessionId: sessionId ?? "" },
          query: { sort },
        })
      ),
    queryKey: leagueOpsKeys.checkIns(id, sessionId ?? "", sort),
    // A check-in tablet stays focused, so poll while players are arriving.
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
      readLeagueJson(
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
      readLeagueJson(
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
    mutationFn: ({
      sessionId,
      userId,
    }: {
      sessionId: string;
      userId: string;
    }) =>
      readLeagueJson(
        sessionApi["check-ins"][":userId"].$delete({
          param: { id, sessionId, userId },
        })
      ),
    onSettled: (_data, _error, { sessionId }) => invalidate(sessionId),
  });
};

// ---------------------------------------------------------------------------
// Player check-in by QR / link (public page)
// ---------------------------------------------------------------------------

const checkInApi = apiClient.api.v1.leagues["check-in"][":token"];

export const usePlayerCheckIn = (token: string) =>
  useQuery({
    enabled: token.length > 0,
    queryFn: () => readLeagueJson(checkInApi.$get({ param: { token } })),
    queryKey: leagueOpsKeys.playerCheckIn(token),
    retry: noRetryOnClientError,
  });

export const useSubmitPlayerCheckIn = (token: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (source: "qr" | "link") => {
      // Lenient body parse on the server; see requestCheckInToken.
      const args = { json: { source }, param: { token } };
      return readLeagueJson(checkInApi.$post(args));
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: leagueOpsKeys.playerCheckIn(token),
      }),
  });
};

// ---------------------------------------------------------------------------
// Row types for components
// ---------------------------------------------------------------------------

type DataOf<T extends (...args: never[]) => { data: unknown }> = NonNullable<
  ReturnType<T>["data"]
>;

export type LeagueRoster = DataOf<typeof useLeagueRoster>;
export type RosterMember = LeagueRoster["members"][number];
export type LeagueTeam = LeagueRoster["teams"][number];
export type LeagueDivision = DataOf<
  typeof useLeagueDivisions
>["divisions"][number];
type LeagueSessionsResponse = DataOf<typeof useLeagueSessions>;
export type LeagueSession = LeagueSessionsResponse["sessions"][number];
export type CheckInDesk = DataOf<typeof useLeagueCheckIns>;
export type DeskParticipant = CheckInDesk["participants"][number];
export type PlayerCheckInDetail = DataOf<typeof usePlayerCheckIn>;
