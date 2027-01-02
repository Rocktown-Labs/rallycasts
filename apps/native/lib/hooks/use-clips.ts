import { env } from "@rallycaststv/env/native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { readApiJson } from "@/lib/api";
import { fetchWithSessionCookies } from "@/lib/api-client";
import type {
  ClipSuggestionsStatus,
  PublishMode,
  VideoSuggestedClip,
  Visibility,
} from "@/lib/clips";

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

export interface SuggestedClipsResponse {
  clips: VideoSuggestedClip[];
  status: ClipSuggestionsStatus;
  videoId: string;
}

export interface VideoPlaybackResponse {
  playbackUrl: string;
  source?: "r2" | string;
}

export function useVideoPlayback(videoId: string, enabled = true) {
  return useQuery({
    enabled: enabled && videoId.length > 0,
    queryKey: ["videos", videoId, "playback"],
    queryFn: () =>
      serverJson<VideoPlaybackResponse>(
        `/api/v1/videos/${encodeURIComponent(videoId)}/playback`
      ),
  });
}

export function useSuggestedClips(videoId: string, enabled = true) {
  return useQuery({
    enabled: enabled && videoId.length > 0,
    queryKey: ["videos", videoId, "suggested-clips"],
    queryFn: () =>
      serverJson<SuggestedClipsResponse>(
        `/api/v1/videos/${encodeURIComponent(videoId)}/suggested-clips`
      ),
    refetchInterval: (query) =>
      query.state.data?.status === "pending" ? 4000 : false,
  });
}

export function useAnalyzeSuggestedClips(videoId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      serverJson<SuggestedClipsResponse>(
        `/api/v1/videos/${encodeURIComponent(videoId)}/suggested-clips/analyze`,
        { method: "POST" }
      ),
    onSuccess: (data) => {
      queryClient.setQueryData(["videos", videoId, "suggested-clips"], data);
    },
  });
}

export function useAcceptSuggestedClip(videoId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      clipId,
      ...body
    }: {
      clipId: string;
      endSeconds?: number;
      startSeconds?: number;
      taggedUserIds?: string[];
      title?: string;
      visibility?: Visibility;
    }) =>
      serverJson<{ suggestion: VideoSuggestedClip; video: { id: string; title: string } }>(
        `/api/v1/videos/${encodeURIComponent(videoId)}/suggested-clips/${encodeURIComponent(clipId)}/accept`,
        {
          body: JSON.stringify(body),
          method: "POST",
        }
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["videos", videoId, "suggested-clips"],
      });
    },
  });
}

export function useDismissSuggestedClip(videoId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (clipId: string) =>
      serverJson<{ suggestion: VideoSuggestedClip }>(
        `/api/v1/videos/${encodeURIComponent(videoId)}/suggested-clips/${encodeURIComponent(clipId)}/dismiss`,
        { method: "POST" }
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["videos", videoId, "suggested-clips"],
      });
    },
  });
}

export function useCreateClip(videoId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      endTime: number;
      startTime: number;
      taggedUserIds?: string[];
      title: string;
      visibility?: Visibility;
    }) =>
      serverJson<{ video: { id: string; playbackId?: string | null; title: string } }>(
        `/api/v1/videos/${encodeURIComponent(videoId)}/clips`,
        {
          body: JSON.stringify(body),
          method: "POST",
        }
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["videos"] });
      void queryClient.invalidateQueries({ queryKey: ["studio"] });
    },
  });
}

export function usePublishSavedClip() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      clipVideoId,
      ...body
    }: {
      clipVideoId: string;
      publish: boolean;
      taggedUserIds?: string[];
      title: string;
      visibility: Visibility;
    }) =>
      serverJson<{ video: { id: string } }>(
        `/api/v1/videos/${encodeURIComponent(clipVideoId)}`,
        {
          body: JSON.stringify(body),
          method: "PATCH",
        }
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["videos"] });
      void queryClient.invalidateQueries({ queryKey: ["casting-jobs"] });
      void queryClient.invalidateQueries({ queryKey: ["studio"] });
    },
  });
}

export function usePublishVideo(videoId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      clipIds?: string[];
      includeFullMatch?: boolean;
      mode: PublishMode;
      taggedUserIds?: string[];
      title: string;
      visibility?: Visibility;
    }) =>
      serverJson<{ clips: { id: string }[]; video: { id: string } }>(
        `/api/v1/videos/${encodeURIComponent(videoId)}/publish`,
        {
          body: JSON.stringify(body),
          method: "POST",
        }
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["videos"] });
      void queryClient.invalidateQueries({ queryKey: ["casting-jobs"] });
      void queryClient.invalidateQueries({ queryKey: ["studio"] });
    },
  });
}
