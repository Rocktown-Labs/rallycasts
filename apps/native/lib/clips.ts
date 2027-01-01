/**
 * Wave 1 Raw Footage Handoff, AI Suggested Clips & Native Clip Editor ("Clip it").
 * Pure helpers & types matching Section 11.3 of the Wave 1 spec.
 */

export type ClipSuggestionsStatus = "none" | "pending" | "ready" | "failed";

export type Visibility = "public" | "friends" | "private";

export interface VideoSuggestedClip {
  clipVideoId: string | null;
  createdAt: string;
  endSeconds: number;
  id: string;
  label: string;
  score: number;
  source: "gemini" | "heuristic";
  status: "accepted" | "dismissed" | "suggested";
  startSeconds: number;
  updatedAt: string;
  videoId: string;
}

export interface SavedClipItem {
  durationSeconds: number;
  endSeconds: number;
  id: string;
  playbackId?: string | null;
  startSeconds: number;
  suggestionId?: string | null;
  title: string;
}

export type PostableClipKind = "saved_clip" | "suggestion";

export interface PostableClipItem extends SavedClipItem {
  kind: PostableClipKind;
}

export type PublishMode = "as_is" | "selected";

/** Filter out dismissed AI suggestions for Studio display. */
export const visibleSuggestions = (
  suggestions: VideoSuggestedClip[]
): VideoSuggestedClip[] => suggestions.filter((clip) => clip.status !== "dismissed");

/** Filter strictly to unaccepted `"suggested"` rallies for Prev/Next navigation. */
export const suggestedRallies = (
  suggestions: VideoSuggestedClip[]
): VideoSuggestedClip[] => suggestions.filter((clip) => clip.status === "suggested");

export const buildPostableClips = (
  savedClips: SavedClipItem[],
  suggestions: VideoSuggestedClip[]
): PostableClipItem[] => {
  const merged: PostableClipItem[] = savedClips.map((clip) => ({
    ...clip,
    kind: "saved_clip",
  }));
  for (const s of suggestions) {
    if (merged.some((m) => m.suggestionId === s.id)) {
      continue;
    }
    if (s.status === "accepted" && s.clipVideoId) {
      merged.push({
        durationSeconds: s.endSeconds - s.startSeconds,
        endSeconds: s.endSeconds,
        id: s.clipVideoId,
        kind: "saved_clip",
        startSeconds: s.startSeconds,
        suggestionId: s.id,
        title: s.label,
      });
    } else {
      merged.push({
        durationSeconds: s.endSeconds - s.startSeconds,
        endSeconds: s.endSeconds,
        id: s.id,
        kind: "suggestion",
        startSeconds: s.startSeconds,
        suggestionId: s.id,
        title: s.label,
      });
    }
  }
  return merged;
};

export const replaceSuggestionSelection = (
  selectedIds: string[],
  suggestionId: string,
  createdVideoId: string
): string[] => {
  const next: string[] = [];
  let replaced = false;
  for (const id of selectedIds) {
    const mapped = id === suggestionId ? createdVideoId : id;
    if (id === suggestionId) {
      replaced = true;
    }
    if (!next.includes(mapped)) {
      next.push(mapped);
    }
  }
  if (!replaced && !next.includes(createdVideoId)) {
    next.push(createdVideoId);
  }
  return next;
};

export const partitionPublishTargets = (
  selectedIds: string[],
  postableClips: PostableClipItem[],
  includeFullMatch: boolean
): {
  publishMode: PublishMode | null;
  savedClipVideoIds: string[];
  shouldPublishMain: boolean;
  suggestionIds: string[];
} => {
  const byId = new Map(postableClips.map((item) => [item.id, item]));
  const savedClipVideoIds: string[] = [];
  const suggestionIds: string[] = [];
  for (const id of selectedIds) {
    const item = byId.get(id);
    if (!item) {
      continue;
    }
    if (item.kind === "saved_clip") {
      if (!savedClipVideoIds.includes(item.id)) {
        savedClipVideoIds.push(item.id);
      }
    } else if (!suggestionIds.includes(item.id)) {
      suggestionIds.push(item.id);
    }
  }
  const shouldPublishMain = includeFullMatch || suggestionIds.length > 0;
  const publishMode: PublishMode | null = shouldPublishMain
    ? suggestionIds.length > 0
      ? "selected"
      : "as_is"
    : null;
  return {
    publishMode,
    savedClipVideoIds,
    shouldPublishMain,
    suggestionIds,
  };
};

export const shouldInitializePostSelection = ({
  clipCount,
  hasInitialized,
  postOpen,
}: {
  clipCount: number;
  hasInitialized: boolean;
  postOpen: boolean;
}): boolean => postOpen && !hasInitialized && clipCount > 0;

export const VISIBILITY_CHOICES: {
  label: string;
  value: Visibility;
}[] = [
  { label: "Everyone", value: "public" },
  { label: "Followers", value: "friends" },
  { label: "Only me", value: "private" },
];

export const MIN_CLIP_SECONDS = 3;
export const MAX_CLIP_SECONDS = 120;

export const clampClipRange = (
  startSeconds: number,
  endSeconds: number,
  videoDuration: number
): { endSeconds: number; startSeconds: number } => {
  const maxDur = Math.max(MIN_CLIP_SECONDS, Math.floor(videoDuration));
  const start = Math.max(0, Math.min(Math.floor(startSeconds), maxDur - MIN_CLIP_SECONDS));
  const maxEnd = Math.min(maxDur, start + MAX_CLIP_SECONDS);
  const end = Math.max(start + MIN_CLIP_SECONDS, Math.min(Math.floor(endSeconds), maxEnd));
  return { endSeconds: end, startSeconds: start };
};

export const formatClipTime = (totalSeconds: number): string => {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(secs)}`;
  }
  return `${mins}:${pad(secs)}`;
};

export const findPrevRally = (
  suggestions: VideoSuggestedClip[],
  currentTimeSeconds: number
): VideoSuggestedClip | null => {
  if (suggestions.length === 0) {
    return null;
  }
  const sorted = [...suggestions].sort((a, b) => a.startSeconds - b.startSeconds);
  const prev = [...sorted].reverse().find((c) => c.startSeconds < currentTimeSeconds - 1);
  return prev ?? sorted[sorted.length - 1] ?? null;
};

export const findNextRally = (
  suggestions: VideoSuggestedClip[],
  currentTimeSeconds: number
): VideoSuggestedClip | null => {
  if (suggestions.length === 0) {
    return null;
  }
  const sorted = [...suggestions].sort((a, b) => a.startSeconds - b.startSeconds);
  const next = sorted.find((c) => c.startSeconds > currentTimeSeconds + 1);
  return next ?? sorted[0] ?? null;
};
