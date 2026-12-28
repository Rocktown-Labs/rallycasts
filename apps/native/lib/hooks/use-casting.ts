import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";

import type { CasterPackage } from "@/lib/active-mode";
import { apiClient } from "@/lib/api-client";
import { readApiJson } from "@/lib/api";
import type { CastingJob } from "@/lib/casting";
import { demoCasters, type CasterData } from "@/lib/demo-data";
import { demoDataEnabled } from "@/lib/demo-mode";

const castingApi = apiClient.api.v1["casting-jobs"];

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

/** One caster's public card; demo casters only resolve when demo data is on. */
export function useCaster(userId: string) {
  return useQuery({
    enabled: userId.length > 0,
    queryKey: ["casters", userId],
    queryFn: async (): Promise<CasterData | null> => {
      try {
        const data = await readApiJson<{ caster: CasterData }>(
          apiClient.api.v1.casters[":id"].$get({ param: { id: userId } })
        );
        return data.caster ? { ...data.caster, id: data.caster.userId } : null;
      } catch (error) {
        if (demoDataEnabled) {
          return demoCasters.find((caster) => caster.userId === userId) ?? null;
        }
        throw error;
      }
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
      void queryClient.invalidateQueries({ queryKey: ["profile", "me"] });
    },
  });
}

export interface CreateCastingJobInput {
  notes: string;
  package: CasterPackage;
  priceCents: number;
  requestedHours: number;
  startsAt: Date;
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
      const data = await readApiJson<{ job: CastingJob }>(
        castingApi.$post({ json })
      );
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
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["casting-jobs"] });
    },
  });
}

export function useCancelCastingJob() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      readApiJson(
        castingApi[":id"].status.$patch({
          json: { status: "cancelled" },
          param: { id },
        })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["casting-jobs"] });
    },
  });
}
