import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api-client";
import { readApiJson } from "@/lib/api";
import type { ProfilePatch } from "@/lib/profile-form";

export interface UserProfile {
  age?: number | null;
  bio?: string | null;
  email?: string | null;
  emailNotificationsEnabled?: boolean | null;
  homeCity?: string | null;
  homeCourtName?: string | null;
  homeState?: string | null;
  id?: string | null;
  image?: string | null;
  isCaster?: boolean | null;
  isOrganizer?: boolean | null;
  isPlayer?: boolean | null;
  name?: string | null;
  skillLevel?: string | null;
  username?: string | null;
}

export function useProfile() {
  return useQuery({
    queryKey: ["profile", "me"],
    queryFn: async (): Promise<{ profile: UserProfile } | null> => {
      try {
        const response = await apiClient.api.v1.profile.me.$get();
        if ((response.status as number) === 401) {
          return null;
        }
        if (!response.ok) {
          return null;
        }
        return await response.json();
      } catch {
        return null;
      }
    },
  });
}

export function useUpdateProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (json: ProfilePatch) =>
      readApiJson(apiClient.api.v1.profile.me.$patch({ json })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["profile"] });
    },
  });
}

/** null while the name is too short to check; true or false once checked. */
export function useUsernameAvailable(username: string, current?: string | null) {
  const value = username.trim();
  const unchanged = value.toLowerCase() === (current ?? "").toLowerCase();
  return useQuery({
    enabled: value.length >= 3 && !unchanged,
    queryKey: ["profile", "check-username", value.toLowerCase()],
    queryFn: async () => {
      const data = await readApiJson<{ available: boolean }>(
        apiClient.api.v1.profile["check-username"].$get({
          query: { username: value },
        })
      );
      return data.available;
    },
    staleTime: 30_000,
  });
}
