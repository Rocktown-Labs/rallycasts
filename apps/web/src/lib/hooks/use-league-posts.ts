import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";

import { LeagueApiError, leagueKeys, leagueRest } from "./use-leagues";

/** League announcements (spec Appendix A.6). Newest first, no pinning. */

export type LeaguePostType =
  | "announcement"
  | "discussion"
  | "draft_recap"
  | "video_auto_post";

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

export const POSTS_PAGE_SIZE = 20;

export const leaguePostKeys = {
  all: (id: string) => [...leagueKeys.detail(id), "posts"] as const,
  list: (id: string, code?: string) =>
    [...leaguePostKeys.all(id), code ?? null] as const,
};

const postsPath = (id: string) => `/${encodeURIComponent(id)}/posts`;

export const postsQueryPath = (id: string, offset: number, code?: string) => {
  const query = new URLSearchParams({
    limit: String(POSTS_PAGE_SIZE),
    offset: String(offset),
  });
  if (code) {
    query.set("code", code);
  }
  return `${postsPath(id)}?${query.toString()}`;
};

export const useLeaguePosts = (id: string, code?: string, enabled = true) =>
  useInfiniteQuery({
    enabled: enabled && id.length > 0,
    getNextPageParam: (last: LeaguePostsPage) => last.nextOffset ?? undefined,
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      leagueRest<LeaguePostsPage>(postsQueryPath(id, pageParam, code)),
    queryKey: leaguePostKeys.list(id, code),
    retry: (failureCount, error) =>
      !(error instanceof LeagueApiError && error.status < 500) &&
      failureCount < 2,
  });

const useInvalidatePosts = (id: string) => {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: leaguePostKeys.all(id) });
};

export const useCreateLeaguePost = (id: string) => {
  const invalidate = useInvalidatePosts(id);
  return useMutation({
    mutationFn: (bodyCopy: string) =>
      leagueRest<{ post: LeaguePostView }>(postsPath(id), {
        body: { bodyCopy: bodyCopy.trim(), postType: "announcement" },
        method: "POST",
      }),
    onSuccess: invalidate,
  });
};

export const useUpdateLeaguePost = (id: string) => {
  const invalidate = useInvalidatePosts(id);
  return useMutation({
    mutationFn: ({ bodyCopy, postId }: { bodyCopy: string; postId: string }) =>
      leagueRest<{ post: LeaguePostView }>(
        `${postsPath(id)}/${encodeURIComponent(postId)}`,
        { body: { bodyCopy: bodyCopy.trim() }, method: "PATCH" }
      ),
    onSuccess: invalidate,
  });
};

export const useDeleteLeaguePost = (id: string) => {
  const invalidate = useInvalidatePosts(id);
  return useMutation({
    mutationFn: (postId: string) =>
      leagueRest<{ deleted: true; id: string }>(
        `${postsPath(id)}/${encodeURIComponent(postId)}`,
        { method: "DELETE" }
      ),
    onSuccess: invalidate,
  });
};
