import { env } from "@rallycaststv/env/web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferRequestType } from "hono/client";

import { apiClient } from "@/lib/api-client";

import { readApiJson } from "./api";

export type LeagueContainer = "league" | "ladder";
export type LeagueSessionFormat =
  | "social_rotate"
  | "fixed_shuffle"
  | "pool_play"
  | "up_down_ladder";
export type LeagueVisibility = "public" | "private" | "hidden";
export type LeagueMatchupType = "doubles" | "singles" | "team";
export type LeagueStatus =
  | "recruiting"
  | "drafting"
  | "active"
  | "playoffs"
  | "completed"
  | "cancelled";

export type CreateLeagueInput = InferRequestType<
  typeof apiClient.api.v1.leagues.$post
>["json"] & { organizationId: string };

export type UpdateLeagueInput = InferRequestType<
  (typeof apiClient.api.v1.leagues)[":id"]["$patch"]
>["json"];

export interface PublicLeagueFilters {
  containerType?: LeagueContainer;
  organizationId?: string;
  q?: string;
  sessionFormat?: LeagueSessionFormat;
  state?: string;
}

export interface JoinLeagueInput {
  divisionId?: string;
  partnerUsername?: string;
}

/** Query keys from spec §7.8; every key nests under `leagues`. */
export const leagueKeys = {
  all: ["leagues"] as const,
  detail: (id: string) => [...leagueKeys.all, id] as const,
  list: (filters: PublicLeagueFilters) =>
    [...leagueKeys.lists(), filters] as const,
  lists: () => [...leagueKeys.all, "list"] as const,
  mine: () => [...leagueKeys.all, "mine"] as const,
  publicDetail: (id: string, code?: string) =>
    [...leagueKeys.all, "public", id, code ?? null] as const,
};

/**
 * League errors keep the server's machine `code` (LEAGUE_NOT_FOUND,
 * CAPACITY_REACHED, …) so screens can show a specific state instead of a
 * generic toast.
 */
export class LeagueApiError extends Error {
  readonly code: string | null;
  readonly status: number;

  constructor(message: string, status: number, code: string | null) {
    super(message);
    this.name = "LeagueApiError";
    this.code = code;
    this.status = status;
  }
}

interface LeagueResponseLike {
  json: () => Promise<unknown>;
  ok: boolean;
  status: number;
  statusText: string;
}

export const toLeagueApiError = async (response: LeagueResponseLike) => {
  const body = (await response.json().catch(() => null)) as {
    code?: unknown;
    message?: unknown;
  } | null;
  const message =
    typeof body?.message === "string" && body.message
      ? body.message
      : response.statusText || `Request failed (${response.status})`;
  const code = typeof body?.code === "string" ? body.code : null;
  return new LeagueApiError(message, response.status, code);
};

export const readLeagueJson = async <R extends LeagueResponseLike>(
  request: Promise<R>
) => {
  const response = await request;
  if (!response.ok) {
    throw await toLeagueApiError(response);
  }
  return readApiJson(Promise.resolve(response));
};

/** Absolute league API URL, e.g. `leagueApiUrl("/lg_1/posts")`. */
export const leagueApiUrl = (path: string) =>
  `${env.VITE_SERVER_URL.replace(/\/+$/u, "")}/api/v1/leagues${path}`;

/**
 * Wave 5 routes (spec Appendix A) ship in a separate server PR, so the typed
 * RPC client can't see them yet. This plain request keeps the same cookies
 * and error handling; `T` is the Appendix A response shape.
 */
export const leagueRest = async <T>(
  path: string,
  init: { body?: unknown; method?: "DELETE" | "GET" | "PATCH" | "POST" } = {}
): Promise<T> => {
  const response = await fetch(leagueApiUrl(path), {
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    credentials: "include",
    headers:
      init.body === undefined
        ? undefined
        : { "Content-Type": "application/json" },
    method: init.method ?? "GET",
  });
  if (!response.ok) {
    throw await toLeagueApiError(response);
  }
  return (await response.json()) as T;
};

export const useMyLeagues = () =>
  useQuery({
    queryFn: () => readLeagueJson(apiClient.api.v1.leagues.mine.$get()),
    queryKey: leagueKeys.mine(),
  });

export const useLeague = (id: string) =>
  useQuery({
    enabled: id.length > 0,
    queryFn: () =>
      readLeagueJson(
        apiClient.api.v1.leagues[":id"].$get({
          param: { id },
        })
      ),
    queryKey: leagueKeys.detail(id),
  });

export const usePublicLeagues = (filters: PublicLeagueFilters = {}) => {
  // The server rejects blank `q`/`state` (min length 1); drop them so the
  // request and the cache key describe the same query.
  const query = Object.fromEntries(
    Object.entries(filters).filter(
      ([, value]) => typeof value === "string" && value.trim().length > 0
    )
  ) as PublicLeagueFilters;
  return useQuery({
    queryFn: () => readLeagueJson(apiClient.api.v1.leagues.$get({ query })),
    queryKey: leagueKeys.list(query),
  });
};

export const usePublicLeague = (id: string, code?: string) =>
  useQuery({
    enabled: id.length > 0,
    queryFn: () => {
      // The public detail route reads `?code=` without a validator, so the
      // RPC type has no query slot; pass it through a non-literal args object.
      const args = code
        ? { param: { id }, query: { code } }
        : { param: { id } };
      return readLeagueJson(apiClient.api.v1.leagues.public[":id"].$get(args));
    },
    queryKey: leagueKeys.publicDetail(id, code),
    retry: (failureCount, error) =>
      !(error instanceof LeagueApiError && error.status < 500) &&
      failureCount < 2,
  });

export const useJoinLeague = (code: string | null | undefined) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: JoinLeagueInput) => {
      if (!code) {
        return Promise.reject(
          new LeagueApiError(
            "This league isn't open for joining.",
            409,
            "LEAGUE_LOCKED"
          )
        );
      }
      const json: JoinLeagueInput = {};
      if (input.divisionId) {
        json.divisionId = input.divisionId;
      }
      const partner = input.partnerUsername?.trim().replace(/^@/u, "");
      if (partner) {
        json.partnerUsername = partner;
      }
      // The join route parses its body leniently (no zod validator), so the
      // RPC type has no json slot; pass it through a non-literal args object.
      const args = { json, param: { code } };
      return readLeagueJson(apiClient.api.v1.leagues.join[":code"].$post(args));
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: leagueKeys.all });
    },
  });
};

export const useCreateLeague = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (json: CreateLeagueInput) =>
      readLeagueJson(apiClient.api.v1.leagues.$post({ json })),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: leagueKeys.all });
    },
  });
};

export const useUpdateLeague = (id: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (json: UpdateLeagueInput) =>
      readLeagueJson(
        apiClient.api.v1.leagues[":id"].$patch({
          json,
          param: { id },
        })
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: leagueKeys.all });
    },
  });
};

export const useCancelLeague = (id: string) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () =>
      readLeagueJson(
        apiClient.api.v1.leagues[":id"].cancel.$post({ param: { id } })
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: leagueKeys.all });
    },
  });
};

export type MyLeague = NonNullable<
  ReturnType<typeof useMyLeagues>["data"]
>["leagues"][number];
export type PublicLeagueSummary = NonNullable<
  ReturnType<typeof usePublicLeagues>["data"]
>["leagues"][number];
export type PublicLeagueDetail = NonNullable<
  ReturnType<typeof usePublicLeague>["data"]
>;
export type ManagedLeagueDetail = NonNullable<
  ReturnType<typeof useLeague>["data"]
>;
