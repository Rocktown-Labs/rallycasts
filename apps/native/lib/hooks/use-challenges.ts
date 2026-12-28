import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api-client";
import { readApiJson } from "@/lib/api";
import type { ChallengeResult, ChallengeRow } from "@/lib/challenges";

export function useMyChallenges(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["challenges", "me"],
    queryFn: async () => {
      const data = await readApiJson<{ challenges: ChallengeRow[] }>(
        apiClient.api.v1.challenges.me.$get()
      );
      return data.challenges ?? [];
    },
  });
}

export function useRespondToChallenge() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      response,
    }: {
      id: string;
      response: "accepted" | "cancelled" | "declined";
    }) =>
      readApiJson(
        apiClient.api.v1.challenges[":id"].respond.$patch({
          json: { response },
          param: { id },
        })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["challenges"] });
    },
  });
}

export function useReportChallengeResult() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, result }: { id: string; result: ChallengeResult }) =>
      readApiJson(
        apiClient.api.v1.challenges[":id"].result.$patch({
          json: { result },
          param: { id },
        })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["challenges"] });
    },
  });
}
