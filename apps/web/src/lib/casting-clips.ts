import type { SuggestedClip } from "./casting-orders";

/** Clip editor helpers for the "Clip it" portal. */

const TIME_PATTERN =
  /^(?:(?<hours>\d+):)?(?<minutes>\d{1,3}):(?<seconds>\d{2})$/u;

/**
 * Parse what someone typed into a Start/End box: seconds ("95"), m:ss
 * ("1:35") or h:mm:ss. Returns null when it isn't a time.
 */
export const parseClipTimeInput = (value: string): number | null => {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (/^\d+(?:\.\d+)?$/u.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
  }
  const match = TIME_PATTERN.exec(trimmed);
  if (!match) {
    return null;
  }
  const hours = match.groups?.hours ? Number(match.groups.hours) : 0;
  const minutes = Number(match.groups?.minutes);
  const seconds = Number(match.groups?.seconds);
  if (minutes >= 60 || seconds >= 60) {
    return null;
  }
  return hours * 3600 + minutes * 60 + seconds;
};

export const formatClipTimeInput = (seconds: number): string => {
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
};

export const sortSuggestions = (suggestions: SuggestedClip[]) =>
  suggestions.toSorted((left, right) => left.startSeconds - right.startSeconds);

/** The first suggestion whose rally starts after the current selection. */
export const nextSuggestion = (
  suggestions: SuggestedClip[],
  currentStart: number
): SuggestedClip | null => {
  const sorted = sortSuggestions(suggestions);
  return sorted.find((item) => item.startSeconds > currentStart + 0.5) ?? null;
};

/** The last suggestion whose rally starts before the current selection. */
export const previousSuggestion = (
  suggestions: SuggestedClip[],
  currentStart: number
): SuggestedClip | null => {
  const sorted = sortSuggestions(suggestions);
  const earlier = sorted.filter(
    (item) => item.startSeconds < currentStart - 0.5
  );
  return earlier.at(-1) ?? null;
};

/** Clamp a suggestion's range to the source video. */
export const selectionForSuggestion = (
  suggestion: Pick<SuggestedClip, "endSeconds" | "startSeconds">,
  duration: number
) => {
  const start = Math.max(0, Math.min(suggestion.startSeconds, duration));
  const end = Math.max(start, Math.min(suggestion.endSeconds, duration));
  return { end, start };
};
