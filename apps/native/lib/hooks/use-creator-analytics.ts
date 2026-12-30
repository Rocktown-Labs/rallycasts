import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api-client";
import { readApiJson } from "@/lib/api";

export { formatWatchTime } from "@/lib/watch-time";

export interface CreatorVideoStat {
  createdAt: string | null;
  id: string;
  muxPlaybackId: string | null;
  thumbnailUrl: string | null;
  title: string;
  viewCount: number;
}

export interface CreatorAnalytics {
  followers: number;
  following: number;
  friends: number;
  liveStreams: number;
  topVideos: CreatorVideoStat[];
  totals: {
    completedViews: number;
    totalVideos: number;
    totalViews: number;
    watchTimeSeconds: number;
  };
  viewsByDay: { date: string; views: number }[];
}

export function useCreatorAnalytics(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["creator-analytics"],
    queryFn: () => readApiJson<CreatorAnalytics>(apiClient.api.v1.creator.analytics.$get()),
  });
}

/** 45 → "45s", 125 → "2m", 3_900 → "1h 5m". Same as the web page. */
