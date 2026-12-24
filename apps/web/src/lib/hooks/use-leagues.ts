import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api-client";

import { readApiJson } from "./api";

export type LeagueContainer = "league" | "ladder";
export type LeagueSessionFormat =
  | "social_rotate"
  | "fixed_shuffle"
  | "pool_play"
  | "up_down_ladder";
export type LeagueVisibility = "public" | "private" | "hidden";

export interface CreateLeagueInput {
  containerType: LeagueContainer;
  courtLabels?: string[];
  description?: string;
  divisionLabel?: string;
  entryFeeCents?: number;
  locationLabel: string;
  maxUnits?: number;
  name: string;
  organizationId: string;
  seasonWeeks?: number;
  sessionFormat: LeagueSessionFormat;
  visibility?: LeagueVisibility;
}

export interface UpdateLeagueInput {
  courtLabels?: string[];
  description?: string | null;
  divisionLabel?: string | null;
  entryFeeCents?: number;
  locationLabel?: string;
  maxUnits?: number;
  name?: string;
  seasonWeeks?: number;
  visibility?: LeagueVisibility;
}

export const useMyLeagues = () =>
  useQuery({
    queryFn: () => readApiJson(apiClient.api.v1.leagues.mine.$get()),
    queryKey: ["leagues", "mine"],
  });

export const useLeague = (id: string) =>
  useQuery({
    enabled: id.length > 0,
    queryFn: () =>
      readApiJson(
        apiClient.api.v1.leagues[":id"].$get({
          param: { id },
        })
      ),
    queryKey: ["leagues", id],
  });

export const useCreateLeague = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (json: CreateLeagueInput) =>
      readApiJson(apiClient.api.v1.leagues.$post({ json })),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["leagues"] });
    },
  });
};

export const useUpdateLeague = (id: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (json: UpdateLeagueInput) =>
      readApiJson(
        apiClient.api.v1.leagues[":id"].$patch({
          json,
          param: { id },
        })
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["leagues"] });
      queryClient.invalidateQueries({ queryKey: ["leagues", id] });
    },
  });
};

export const useLeagueMatchups = (id: string) =>
  useQuery({
    enabled: id.length > 0,
    queryFn: () =>
      readApiJson(
        apiClient.api.v1.leagues[":id"].matchups.$get({
          param: { id },
        })
      ),
    queryKey: ["leagues", id, "matchups"],
  });

export const useLeagueStandings = (id: string) =>
  useQuery({
    enabled: id.length > 0,
    queryFn: () =>
      readApiJson(
        apiClient.api.v1.leagues[":id"].standings.$get({
          param: { id },
        })
      ),
    queryKey: ["leagues", id, "standings"],
  });
