import { env } from "@rallycaststv/env/native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";

import { readApiJson } from "@/lib/api";
import { apiClient, fetchWithSessionCookies } from "@/lib/api-client";
import type { CasterHub } from "@/lib/caster-hub";
import type { CastingJobStatus } from "@/lib/casting";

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

export function useCasterHub(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["casting-jobs", "caster-hub"],
    queryFn: () => readApiJson<CasterHub>(castingApi.caster.hub.$get()),
    refetchInterval: enabled ? 10_000 : false,
  });
}

function useRefreshCasting() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ["casting-jobs"] });
  };
}

export function useRespondToOffer() {
  const refresh = useRefreshCasting();
  return useMutation({
    mutationFn: ({
      jobId,
      offerId,
      status,
    }: {
      jobId: string;
      offerId: string;
      status: "accepted" | "declined";
    }) =>
      readApiJson(
        castingApi[":id"].offers[":offerId"].respond.$post({
          json: { status },
          param: { id: jobId, offerId },
        })
      ),
    onSettled: refresh,
  });
}

export function useAdvanceCasterJob() {
  const refresh = useRefreshCasting();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: CastingJobStatus }) =>
      serverJson(`/api/v1/casting-jobs/${encodeURIComponent(id)}/status`, {
        body: JSON.stringify({ status }),
        method: "PATCH",
      }),
    onSettled: refresh,
  });
}

export function useVerifyMeetupCode(id: string) {
  const refresh = useRefreshCasting();
  return useMutation({
    mutationFn: (code: string) =>
      serverJson<{ metAt: string; status: string }>(
        `/api/v1/casting-jobs/${encodeURIComponent(id)}/meetup`,
        {
          body: JSON.stringify({ code }),
          method: "POST",
        }
      ),
    onSuccess: refresh,
  });
}

export function useRequestExtension(id: string) {
  const refresh = useRefreshCasting();
  return useMutation({
    mutationFn: (hours: 1 | 2 = 1) =>
      serverJson<{
        extension: { hours: number; priceCents: number; requestedAt: string };
        id: string;
      }>(`/api/v1/casting-jobs/${encodeURIComponent(id)}/extension`, {
        body: JSON.stringify({ hours }),
        method: "POST",
      }),
    onSuccess: refresh,
  });
}

export function useDeliverCastingJob(id: string) {
  const refresh = useRefreshCasting();
  return useMutation({
    mutationFn: (videoId: string) =>
      serverJson<{ id: string; rawVideoId: string; visibility: "private" }>(
        `/api/v1/casting-jobs/${encodeURIComponent(id)}/deliver`,
        {
          body: JSON.stringify({ videoId }),
          method: "POST",
        }
      ),
    onSuccess: refresh,
  });
}

/** Stripe Connect onboarding for payouts, opened in the in-app browser. */
export function useSetupPayouts() {
  const refresh = useRefreshCasting();
  return useMutation({
    mutationFn: async () => {
      const data = await readApiJson<{ url?: string }>(
        apiClient.api.v1.stripe.caster.payouts.setup.$post()
      );
      if (!data.url) {
        throw new Error("Payout setup could not start. Try again in a moment.");
      }
      await WebBrowser.openBrowserAsync(data.url);
    },
    onSettled: refresh,
  });
}
