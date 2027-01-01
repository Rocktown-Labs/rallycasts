import { env } from "@rallycaststv/env/web";

/**
 * AI suggested clips ("rallies") for a video the signed-in user owns.
 * Plain typed fetch so it works whether or not the server's AppType
 * includes these routes yet.
 */

export type ClipSuggestionsStatus = "failed" | "none" | "pending" | "ready";

export type ClipVisibility = "friends" | "private" | "public";

export interface VideoSuggestedClip {
  clipVideoId?: string | null;
  createdAt?: string;
  endSeconds: number;
  id: string;
  label: string;
  score?: number | null;
  source?: string | null;
  startSeconds: number;
  status?: "accepted" | "dismissed" | "suggested";
  updatedAt?: string;
  videoId?: string;
}

export interface SuggestedClipsResponse {
  clips: VideoSuggestedClip[];
  status: ClipSuggestionsStatus;
  videoId: string;
}

export interface AcceptSuggestedClipInput {
  endSeconds?: number;
  startSeconds?: number;
  taggedUserIds?: string[];
  title?: string;
  visibility?: ClipVisibility;
}

export interface AcceptSuggestedClipResponse {
  suggestion: VideoSuggestedClip;
  video: { id: string; title?: string | null };
}

export class SuggestedClipsError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "SuggestedClipsError";
    this.status = status;
  }
}

const videoPath = (videoId: string) =>
  `${env.VITE_SERVER_URL.replace(/\/+$/u, "")}/api/v1/videos/${encodeURIComponent(videoId)}/suggested-clips`;

async function request<T>(
  url: string,
  method: "GET" | "POST" = "GET",
  body?: unknown
): Promise<T> {
  const init: RequestInit = { credentials: "include", method };
  if (method === "POST") {
    init.body = JSON.stringify(body ?? {});
    init.headers = { "content-type": "application/json" };
  }
  const response = await fetch(url, init);
  const text = await response.text();
  let parsed: unknown = null;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = null;
    }
  }
  if (!response.ok) {
    const record = (parsed ?? {}) as { error?: string; message?: string };
    throw new SuggestedClipsError(
      record.message ?? record.error ?? `Request failed (${response.status})`,
      response.status
    );
  }
  return parsed as T;
}

const normalize = (
  videoId: string,
  data: Partial<SuggestedClipsResponse> | null
): SuggestedClipsResponse => ({
  clips: (data?.clips ?? []).toSorted(
    (left, right) => left.startSeconds - right.startSeconds
  ),
  status: data?.status ?? "none",
  videoId: data?.videoId ?? videoId,
});

export const suggestedClipsApi = {
  accept: (
    videoId: string,
    clipId: string,
    input: AcceptSuggestedClipInput = {}
  ) =>
    request<AcceptSuggestedClipResponse>(
      `${videoPath(videoId)}/${encodeURIComponent(clipId)}/accept`,
      "POST",
      input
    ),
  analyze: async (videoId: string) =>
    normalize(
      videoId,
      await request<SuggestedClipsResponse>(
        `${videoPath(videoId)}/analyze`,
        "POST"
      )
    ),
  dismiss: (videoId: string, clipId: string) =>
    request<{ suggestion: VideoSuggestedClip }>(
      `${videoPath(videoId)}/${encodeURIComponent(clipId)}/dismiss`,
      "POST"
    ),
  list: async (videoId: string): Promise<SuggestedClipsResponse> => {
    try {
      return normalize(
        videoId,
        await request<SuggestedClipsResponse>(videoPath(videoId))
      );
    } catch (error) {
      // Older servers without the route: behave as "never analysed".
      if (error instanceof SuggestedClipsError && error.status === 404) {
        return normalize(videoId, null);
      }
      throw error;
    }
  },
};

export const suggestedClipsQueryKey = (videoId: string) =>
  ["videos", videoId, "suggested-clips"] as const;

/** Poll every 4 s while analysis runs or the upload is still processing. */
export const suggestedClipsRefetchInterval = (
  status: ClipSuggestionsStatus | undefined,
  videoStatus?: string | null
): number | false =>
  status === "pending" || videoStatus === "processing" ? 4000 : false;

/** Videos shorter than this can't be analysed (server minimum). */
export const SUGGESTED_CLIP_MIN_SECONDS = 15;

const formatRallyTime = (value: number) => {
  const total = Math.max(0, Math.round(value));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

export const formatRallyRange = (clip: {
  endSeconds: number;
  startSeconds: number;
}) => {
  const length = Math.max(0, Math.round(clip.endSeconds - clip.startSeconds));
  return {
    duration: `${length}s`,
    range: `${formatRallyTime(clip.startSeconds)} – ${formatRallyTime(clip.endSeconds)}`,
  };
};

/**
 * A failed accept must never turn into a second, untracked clip.
 * 409: the rally was already cut, so return the clip it became.
 * 404: the rally is gone, so report it as stale.
 */
export const existingClipForSuggestion = async (
  error: unknown,
  videoId: string,
  suggestionId: string
): Promise<{ video: { id: string } }> => {
  if (!(error instanceof SuggestedClipsError)) {
    throw error;
  }
  if (error.status === 409) {
    const latest = await suggestedClipsApi.list(videoId);
    const clipVideoId = latest.clips.find(
      (item) => item.id === suggestionId
    )?.clipVideoId;
    if (clipVideoId) {
      return { video: { id: clipVideoId } };
    }
    throw new SuggestedClipsError(
      "This rally was already cut into a clip.",
      409
    );
  }
  if (error.status === 404) {
    throw new SuggestedClipsError(
      "That rally is no longer available. Pick another one or trim by hand.",
      404
    );
  }
  throw error;
};
