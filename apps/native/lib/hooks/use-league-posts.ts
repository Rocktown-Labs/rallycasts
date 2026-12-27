import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { readApiJson } from "@/lib/api";
import { leagueApiBase } from "@/lib/league-wave5-api";
import { fetchWithSessionCookies } from "@/lib/api-client";

export type LeaguePostType =
  | "discussion"
  | "announcement"
  | "video_auto_post"
  | "draft_recap";

/** Matches `LeaguePostView` in Appendix A.6. There is no pinned or updated_at field. */
export interface LeaguePostView {
  authorDisplayName: string | null;
  authorImage: string | null;
  authorUserId: string | null;
  authorUsername: string | null;
  bodyCopy: string;
  createdAt: string;
  id: string;
  leagueId: string;
  matchupId: string | null;
  postType: LeaguePostType;
  system: boolean;
  videoPlaybackUrl: string | null;
}

export interface LeaguePostsPage {
  nextOffset: number | null;
  posts: LeaguePostView[];
}

export const MAX_ANNOUNCEMENT_LENGTH = 2000;

export const leaguePostsKeys = {
  all: (leagueId: string) => ["league-posts", leagueId] as const,
};

const postsUrl = (leagueId: string, suffix = "") =>
  `${leagueApiBase()}/api/v1/leagues/${encodeURIComponent(leagueId)}/posts${suffix}`;

const jsonRequest = (method: string, body?: unknown) => ({
  method,
  headers: { "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const useLeaguePosts = (leagueId: string, enabled = true) =>
  useQuery({
    enabled: enabled && Boolean(leagueId),
    queryKey: leaguePostsKeys.all(leagueId),
    queryFn: async () => {
      const url = new URL(postsUrl(leagueId));
      url.searchParams.set("limit", "20");
      url.searchParams.set("offset", "0");
      return readApiJson<LeaguePostsPage>(fetchWithSessionCookies(url.toString()));
    },
  });

const invalidatePosts = (client: QueryClient, leagueId: string) =>
  client.invalidateQueries({ queryKey: leaguePostsKeys.all(leagueId) });

export const useCreateAnnouncement = (leagueId: string) => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (bodyCopy: string) =>
      readApiJson<{ post: LeaguePostView }>(
        fetchWithSessionCookies(
          postsUrl(leagueId),
          jsonRequest("POST", { bodyCopy, postType: "announcement" })
        )
      ),
    onSuccess: () => invalidatePosts(client, leagueId),
  });
};

export const useEditAnnouncement = (leagueId: string) => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ postId, bodyCopy }: { postId: string; bodyCopy: string }) =>
      readApiJson<{ post: LeaguePostView }>(
        fetchWithSessionCookies(
          postsUrl(leagueId, `/${encodeURIComponent(postId)}`),
          jsonRequest("PATCH", { bodyCopy })
        )
      ),
    onSuccess: () => invalidatePosts(client, leagueId),
  });
};

export const useDeleteAnnouncement = (leagueId: string) => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (postId: string) =>
      readApiJson<{ id: string; deleted: true }>(
        fetchWithSessionCookies(
          postsUrl(leagueId, `/${encodeURIComponent(postId)}`),
          { method: "DELETE" }
        )
      ),
    onSuccess: () => invalidatePosts(client, leagueId),
  });
};
