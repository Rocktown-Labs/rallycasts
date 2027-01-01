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

export type PublishMode = "as_is" | "selected";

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
