import { env } from "@rallycaststv/env/native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";

import type { CasterPackage } from "@/lib/active-mode";
import { readApiJson } from "@/lib/api";
import { apiClient, fetchWithSessionCookies } from "@/lib/api-client";
import type {
  CancelPreview,
  CastingJob,
  CastingMode,
} from "@/lib/casting";

const castingApi = apiClient.api.v1["casting-jobs"];

const serverJson = <T>(path: string, init?: RequestInit) =>
  readApiJson<T>(
    fetchWithSessionCookies(`${env.EXPO_PUBLIC_SERVER_URL}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...init?.headers,
      },
    })
  );

const ACTIVE_POLL_STATUSES = new Set([
  "requested",
  "offered",
  "accepted",
  "en_route",
  "arrived",
  "recording",
  "uploading",
]);

export function useCastingJobs(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["casting-jobs"],
    queryFn: async () => {
      const data = await readApiJson<{ jobs: CastingJob[] }>(castingApi.$get());
      return [...(data.jobs ?? [])].sort(
        (a, b) => new Date(b.startsAt).getTime() - new Date(a.startsAt).getTime()
      );
    },
  });
}

export function useCastingJob(id: string, enabled = true) {
  return useQuery({
    enabled: enabled && id.length > 0,
    queryKey: ["casting-jobs", id],
    queryFn: async () => {
      const data = await serverJson<{ job: CastingJob }>(
        `/api/v1/casting-jobs/${encodeURIComponent(id)}`
      );
      return data.job;
    },
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status && ACTIVE_POLL_STATUSES.has(status) ? 5000 : false;
    },
  });
}

export function useCancelPreview(id: string, enabled = true) {
  return useQuery({
    enabled: enabled && id.length > 0,
    queryKey: ["casting-jobs", id, "cancel-preview"],
    queryFn: async () => {
      const data = await serverJson<{ cancelPreview: CancelPreview }>(
        `/api/v1/casting-jobs/${encodeURIComponent(id)}/cancel-preview`
      );
      return data.cancelPreview;
    },
  });
}

/** The signed-in user's own caster application, if any. */
export function useMyCasterProfile(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["casters", "me"],
    queryFn: () =>
      readApiJson<{ caster: { status?: string | null } | null }>(
        apiClient.api.v1.casters.me.$get()
      ),
  });
}

export function useApplyAsCaster() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (json: {
      bio?: string;
      displayName: string;
      hourlyRateCents: number;
      serviceRadiusMiles: number;
    }) => readApiJson(apiClient.api.v1.casters.$post({ json })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["casters"] });
      void queryClient.invalidateQueries({ queryKey: ["casting-jobs", "caster-hub"] });
      void queryClient.invalidateQueries({ queryKey: ["profile", "me"] });
    },
  });
}

export interface CreateCastingJobInput {
  courtLabel?: string;
  mode?: CastingMode;
  notes: string;
  package: CasterPackage;
  priceCents: number;
  requestedHours: number;
  startsAt: Date;
  tipCents?: number;
  venueId?: string;
}

/** Open Stripe Checkout for a job, then refresh the inbox on return. */
export async function payForCastingJob(jobId: string) {
  const data = await readApiJson<{ url?: string }>(
    apiClient.api.v1.stripe["casting-jobs"][":jobId"].pay.$post({
      param: { jobId },
    })
  );
  if (!data.url) {
    throw new Error("Payment could not start. Try Pay to dispatch again.");
  }
  await WebBrowser.openBrowserAsync(data.url);
}

export function useCreateCastingJob() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (json: CreateCastingJobInput) => {
      const data = await serverJson<{ job: CastingJob }>("/api/v1/casting-jobs", {
        body: JSON.stringify({
          ...json,
          startsAt: json.startsAt.toISOString(),
        }),
        method: "POST",
      });
      return data.job;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["casting-jobs"] });
    },
  });
}

export function usePayCastingJob() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: payForCastingJob,
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["casting-jobs"] });
    },
  });
}

export function useRedispatchCastingJob() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      readApiJson(castingApi[":id"].redispatch.$post({ param: { id } })),
    onSuccess: (_, id) => {
      void queryClient.invalidateQueries({ queryKey: ["casting-jobs"] });
      void queryClient.invalidateQueries({ queryKey: ["casting-jobs", id] });
    },
  });
}

export function useCancelCastingJob() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      serverJson<{
        cancellationFeeCents?: number;
        id: string;
        refundedCents?: number;
        status: string;
      }>(`/api/v1/casting-jobs/${encodeURIComponent(id)}/status`, {
        body: JSON.stringify({ status: "cancelled" }),
        method: "PATCH",
      }),
    onSuccess: (_, id) => {
      void queryClient.invalidateQueries({ queryKey: ["casting-jobs"] });
      void queryClient.invalidateQueries({ queryKey: ["casting-jobs", id] });
    },
  });
}

export function useCastingPresence(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (inside: boolean) =>
      serverJson<{
        dispatchedAt: string | null;
        presenceDeadlineAt: string | null;
        status: string;
      }>(`/api/v1/casting-jobs/${encodeURIComponent(id)}/presence`, {
        body: JSON.stringify({ inside }),
        method: "POST",
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["casting-jobs", id] });
    },
  });
}

export function useArriveCastingJob(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (coords: { lat: number; lng: number }) =>
      serverJson<{
        dispatchedAt: string | null;
        distanceMeters: number;
        offered: number;
        presenceDeadlineAt: null;
        status: string;
      }>(`/api/v1/casting-jobs/${encodeURIComponent(id)}/arrive`, {
        body: JSON.stringify(coords),
        method: "POST",
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["casting-jobs", id] });
    },
  });
}

export function useRespondExtension(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (approve: boolean) => {
      const data = await serverJson<{
        approved: boolean;
        checkoutUrl: string | null;
        endsAt?: string;
        id: string;
      }>(`/api/v1/casting-jobs/${encodeURIComponent(id)}/extension/respond`, {
        body: JSON.stringify({ approve }),
        method: "POST",
      });
      if (data.approved && data.checkoutUrl) {
        await WebBrowser.openBrowserAsync(data.checkoutUrl);
      }
      return data;
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["casting-jobs", id] });
      void queryClient.invalidateQueries({ queryKey: ["casting-jobs"] });
    },
  });
}

export function useTipCastingJob(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (tipCents: number) => {
      const data = await serverJson<{ url?: string }>(
        `/api/v1/casting-jobs/${encodeURIComponent(id)}/tip`,
        {
          body: JSON.stringify({ tipCents }),
          method: "POST",
        }
      );
      if (!data.url) {
        throw new Error("Could not start tip checkout. Try again.");
      }
      await WebBrowser.openBrowserAsync(data.url);
      return data;
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["casting-jobs", id] });
      void queryClient.invalidateQueries({ queryKey: ["casting-jobs"] });
    },
  });
}

export function useRateCastingJob(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: { comment?: string; rating: number }) =>
      serverJson(`/api/v1/casting-jobs/${encodeURIComponent(id)}/rate`, {
        body: JSON.stringify(payload),
        method: "POST",
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["casting-jobs", id] });
      void queryClient.invalidateQueries({ queryKey: ["casting-jobs"] });
    },
  });
}
