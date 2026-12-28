import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";

import { apiClient } from "@/lib/api-client";
import { readApiJson } from "@/lib/api";
import type { CasterHub } from "@/lib/caster-hub";
import type { CastingJobStatus } from "@/lib/casting";

const castingApi = apiClient.api.v1["casting-jobs"];

export function useCasterHub(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["casting-jobs", "caster-hub"],
    queryFn: () => readApiJson<CasterHub>(castingApi.caster.hub.$get()),
  });
}

function useRefreshCasting() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: ["casting-jobs"] });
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
      readApiJson(castingApi[":id"].status.$patch({ json: { status }, param: { id } })),
    onSettled: refresh,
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
