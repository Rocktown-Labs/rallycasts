import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api-client";
import { readApiJson } from "@/lib/api";
import { demoCasters, type CasterData } from "@/lib/demo-data";
import { demoDataEnabled } from "@/lib/demo-mode";

export interface CastersResponse {
  casters: CasterData[];
}

export function useCasters() {
  return useQuery({
    queryKey: ["casters"],
    queryFn: async (): Promise<CastersResponse> => {
      try {
        const data = await readApiJson<CastersResponse>(
          apiClient.api.v1.casters.$get()
        );
        if (data?.casters?.length || !demoDataEnabled) {
          return { casters: data?.casters ?? [] };
        }
      } catch (error) {
        if (!demoDataEnabled) {
          throw error;
        }
      }
      // Demo casters only fill in for design builds (EXPO_PUBLIC_DEMO_DATA).
      return { casters: demoCasters };
    },
  });
}
