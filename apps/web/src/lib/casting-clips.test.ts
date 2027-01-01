import { describe, expect, it } from "vitest";

import {
  formatClipTimeInput,
  nextSuggestion,
  parseClipTimeInput,
  previousSuggestion,
  selectionForSuggestion,
  sortSuggestions,
} from "./casting-clips";
import type { SuggestedClip } from "./casting-orders";

const clip = (
  id: string,
  startSeconds: number,
  endSeconds: number
): SuggestedClip => ({
  endSeconds,
  id,
  label: id,
  startSeconds,
});

const suggestions = [clip("b", 60, 80), clip("a", 10, 30), clip("c", 120, 150)];

describe("clip time inputs", () => {
  it("parses seconds, m:ss and h:mm:ss", () => {
    expect(parseClipTimeInput("95")).toBe(95);
    expect(parseClipTimeInput("1:35")).toBe(95);
    expect(parseClipTimeInput("1:02:03")).toBe(3723);
    expect(parseClipTimeInput("12.5")).toBe(12.5);
    expect(parseClipTimeInput("0:00")).toBe(0);
  });

  it("rejects junk and impossible times", () => {
    expect(parseClipTimeInput("")).toBeNull();
    expect(parseClipTimeInput("abc")).toBeNull();
    expect(parseClipTimeInput("1:75")).toBeNull();
    expect(parseClipTimeInput("1:60:00")).toBeNull();
    expect(parseClipTimeInput("-5")).toBeNull();
  });

  it("formats seconds back into m:ss", () => {
    expect(formatClipTimeInput(0)).toBe("0:00");
    expect(formatClipTimeInput(95)).toBe("1:35");
    expect(formatClipTimeInput(3605)).toBe("60:05");
  });
});

describe("suggested rally navigation", () => {
  it("sorts suggestions by start time", () => {
    expect(sortSuggestions(suggestions).map((item) => item.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("finds the next and previous rally", () => {
    expect(previousSuggestion(suggestions, 0)).toBeNull();
    expect(nextSuggestion(suggestions, 0)?.id).toBe("a");
    expect(nextSuggestion(suggestions, 10)?.id).toBe("b");
    expect(previousSuggestion(suggestions, 10)).toBeNull();
    expect(previousSuggestion(suggestions, 60)?.id).toBe("a");
    expect(nextSuggestion(suggestions, 150)).toBeNull();
  });

  it("clamps a suggestion to the video length", () => {
    expect(selectionForSuggestion(clip("a", 10, 30), 100)).toEqual({
      end: 30,
      start: 10,
    });
    expect(selectionForSuggestion(clip("a", 10, 130), 100)).toEqual({
      end: 100,
      start: 10,
    });
    expect(selectionForSuggestion(clip("a", 120, 150), 100)).toEqual({
      end: 100,
      start: 100,
    });
  });
});
