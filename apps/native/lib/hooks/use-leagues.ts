import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { readApiJson } from "@/lib/api";
import { apiClient, fetchWithSessionCookies } from "@/lib/api-client";
import type {
  LeagueContainer,
  LeagueSessionFormat,
  LeagueVisibility,
} from "@/lib/league-labels";

export interface LeagueOrganizationSummary {
  city: string | null;
  id: string;
  isOfficial?: boolean;
  logoUrl: string | null;
  name: string;
  slug: string;
  state: string | null;
}

export interface LeagueNextSessionSummary {
  id: string;
  scheduledAt: string;
  sessionNumber: number;
  status: string;
}

export interface LeagueSummary {
  bestOf: number;
  checkInMode: boolean;
  checkInWindowMinutes: number;
  containerType: LeagueContainer;
  courtLabels: string[];
  createdAt: string;
  currentUnits: number;
  currentWeek: number;
  dayOfWeek: number | null;
  description: string | null;
  divisionLabel: string | null;
  entryFeeCents: number;
  format: string;
  id: string;
  joinCode: string | null;
  ladderRollingCap: number;
  ladderStepFloor: number;
  locationLabel: string;
  matchWindowDays?: number;
  matchupType: "doubles" | "singles" | "team";
  maxUnits: number;
  name: string;
  nextSession: LeagueNextSessionSummary | null;
  operationMode?: "autonomous" | "staffed";
  organization: LeagueOrganizationSummary | null;
  organizationId: string | null;
  participationGraceSessions: number;
  participationMinPct: number;
  playoffEventId: string | null;
  playoffSeededAt: string | null;
  pointTarget: number;
  poolSize: number;
  roundDurationMinutes: number;
  roundsPerNight: number;
  seasonEndAt: string | null;
  seasonStartAt: string | null;
  seasonWeeks: number;
  sessionFormat: LeagueSessionFormat | null;
  skillMax: number | null;
  skillMin: number | null;
  standingsSort: string[];
  startTime: string | null;
  status: string;
  timeZone: string | null;
  updatedAt: string;
  venueId: string | null;
  visibility: LeagueVisibility;
  winBy: number;
}

export interface PublicLeagueDetailResponse {
  canJoin: boolean;
  divisions: Array<{
    id: string;
    ladderStepFloor: number | null;
    leagueId: string;
    maxUnits: number | null;
    name: string;
    skillMax: number | null;
    skillMin: number | null;
    sortOrder: number;
  }>;
  joinCode: string | null;
  league: LeagueSummary;
  organization: LeagueOrganizationSummary | null;
  playoff: {
    eventId: string | null;
    seededAt: string | null;
  } | null;
  standings: Array<{
    avgPointDiff: number;
    displayName: string;
    divisionId: string | null;
    divisionName: string | null;
    eligible: boolean;
    id: string;
    ladderStep: number | null;
    matchesLost: number;
    matchesWon: number;
    participationPct: number;
    pointDiff: number;
    rank: number;
    sessionsPlayed: number;
    stepDelta: number | null;
    subjectId: string;
    subjectType: "team" | "user";
    username: string | null;
    winPct: number;
  }>;
  upcomingSessions: Array<{
    checkedInCount: number;
    courtLabels: string[];
    currentRound: number;
    id: string;
    scheduledAt: string;
    sessionNumber: number;
    status: string;
    title: string | null;
  }>;
  viewer: {
    authenticated: boolean;
    onRoster: boolean;
    teamId: string | null;
  };
}

export interface OrganizerLeagueDetailResponse {
  counts: {
    nextSession: LeagueNextSessionSummary | null;
    rosterActive: number;
    sessionsCompleted: number;
    sessionsScheduled: number;
    teamsActive: number;
  };
  league: LeagueSummary;
  organization: LeagueOrganizationSummary | null;
}

export interface ManagerOrganizationItem {
  organization: {
    city: string | null;
    id: string;
    isOfficial?: boolean;
    logoUrl: string | null;
    name: string;
    slug: string;
    state: string | null;
  };
  role: "admin" | "editor" | "owner";
}

export interface CreateLeagueInput {
  bestOf?: 1 | 3 | 5;
  checkInMode?: boolean;
  checkInWindowMinutes?: number;
  containerType: LeagueContainer;
  courtLabels?: string[];
  dayOfWeek?: number;
  description?: string;
  divisionLabel?: string;
  entryFeeCents?: number;
  ladderRollingCap?: number;
  ladderStepFloor?: number;
  locationLabel: string;
  matchWindowDays?: number;
  matchupType?: "doubles" | "singles" | "team";
  maxUnits?: number;
  name: string;
  operationMode?: "autonomous" | "staffed";
  organizationId: string;
  seasonWeeks?: number;
  sessionFormat: LeagueSessionFormat;
  startTime?: string;
  timeZone?: string;
  visibility?: LeagueVisibility;
}

export interface UpdateLeagueInput {
  courtLabels?: string[];
  dayOfWeek?: number | null;
  description?: string | null;
  divisionLabel?: string | null;
  entryFeeCents?: number;
  locationLabel?: string;
  maxUnits?: number;
  name?: string;
  seasonWeeks?: number;
  startTime?: string | null;
  visibility?: LeagueVisibility;
}

export function usePublicLeagues(filters?: {
  containerType?: LeagueContainer;
  organizationId?: string;
  q?: string;
  sessionFormat?: LeagueSessionFormat;
  state?: string;
}) {
  return useQuery({
    queryFn: () =>
      readApiJson<{ leagues: LeagueSummary[] }>(
        apiClient.api.v1.leagues.$get({
          query: {
            ...(filters?.containerType
              ? { containerType: filters.containerType }
              : {}),
            ...(filters?.organizationId
              ? { organizationId: filters.organizationId }
              : {}),
            ...(filters?.q ? { q: filters.q } : {}),
            ...(filters?.sessionFormat
              ? { sessionFormat: filters.sessionFormat }
              : {}),
            ...(filters?.state ? { state: filters.state } : {}),
          },
        })
      ),
    queryKey: ["leagues", "public", filters ?? {}],
  });
}

export function usePublicLeague(id: string, code?: string) {
  return useQuery({
    enabled: id.length > 0,
    queryFn: () => {
      const url = apiClient.api.v1.leagues.public[":id"].$url({
        param: { id },
      });
      if (code) {
        url.searchParams.set("code", code);
      }
      return readApiJson<PublicLeagueDetailResponse>(
        fetchWithSessionCookies(url.toString())
      );
    },
    queryKey: ["leagues", "public", id, code ?? null],
  });
}

export function useJoinLeague(leagueId: string, joinCode: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input?: {
      divisionId?: string;
      partnerUsername?: string;
      rating?: number;
    }) => {
      const url = apiClient.api.v1.leagues.join[":code"].$url({
        param: { code: joinCode },
      });
      return readApiJson<{
        alreadyOnRoster?: boolean;
        checkoutRequired?: boolean;
        member: {
          displayName: string;
          id: string;
          teamName: string | null;
        };
      }>(
        fetchWithSessionCookies(url.toString(), {
          body: JSON.stringify(input ?? {}),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        })
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["leagues"] });
      await queryClient.invalidateQueries({
        queryKey: ["leagues", "public", leagueId],
      });
    },
  });
}

export function useMyLeagues() {
  return useQuery({
    queryFn: () =>
      readApiJson<{
        leagues: Array<LeagueSummary & { role: "admin" | "owner" }>;
      }>(apiClient.api.v1.leagues.mine.$get()),
    queryKey: ["leagues", "mine"],
  });
}

export function useLeague(id: string) {
  return useQuery({
    enabled: id.length > 0,
    queryFn: () =>
      readApiJson<OrganizerLeagueDetailResponse>(
        apiClient.api.v1.leagues[":id"].$get({
          param: { id },
        })
      ),
    queryKey: ["leagues", id],
  });
}

export function useCreateLeague() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (json: CreateLeagueInput) =>
      readApiJson<{ league: LeagueSummary }>(
        apiClient.api.v1.leagues.$post({ json })
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["leagues"] });
    },
  });
}

export function useUpdateLeague(id: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (json: UpdateLeagueInput) =>
      readApiJson<{ league: LeagueSummary }>(
        apiClient.api.v1.leagues[":id"].$patch({
          json,
          param: { id },
        })
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["leagues"] });
      await queryClient.invalidateQueries({ queryKey: ["leagues", id] });
    },
  });
}

export function useCancelLeague(id: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () =>
      readApiJson<{ league: LeagueSummary }>(
        apiClient.api.v1.leagues[":id"].cancel.$post({
          param: { id },
        })
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["leagues"] });
      await queryClient.invalidateQueries({ queryKey: ["leagues", id] });
    },
  });
}

export function useLeagueMatchups(id: string, code?: string) {
  return useQuery({
    enabled: id.length > 0,
    queryFn: () => {
      const url = apiClient.api.v1.leagues[":id"].matchups.$url({
        param: { id },
      });
      if (code) {
        url.searchParams.set("code", code);
      }
      return readApiJson<{ matchups: unknown[] }>(
        fetchWithSessionCookies(url.toString())
      );
    },
    queryKey: ["leagues", id, "matchups", code ?? null],
  });
}

export function useLeagueStandings(id: string, code?: string) {
  return useQuery({
    enabled: id.length > 0,
    queryFn: () => {
      const url = apiClient.api.v1.leagues[":id"].standings.$url({
        param: { id },
      });
      if (code) {
        url.searchParams.set("code", code);
      }
      return readApiJson<{
        standings: PublicLeagueDetailResponse["standings"];
      }>(fetchWithSessionCookies(url.toString()));
    },
    queryKey: ["leagues", id, "standings", code ?? null],
  });
}

export function useMyManagerOrganizations(enabled = true) {
  return useQuery({
    enabled,
    queryFn: async () => {
      const data = await readApiJson<{
        organizations: ManagerOrganizationItem[];
      }>(apiClient.api.v1.hosts.me.$get());
      const eligible = (data.organizations ?? []).filter(
        (entry) => entry.role === "owner" || entry.role === "admin"
      );
      return {
        allCount: (data.organizations ?? []).length,
        organizations: eligible,
      };
    },
    queryKey: ["organizations", "me", "managers"],
  });
}
