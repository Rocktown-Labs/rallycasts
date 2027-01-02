// @ts-expect-error -- bun:test types are provided at runtime by Bun
import { describe, expect, it } from "bun:test";

import {
  suggestedRallies,
  visibleSuggestions,
  type VideoSuggestedClip,
} from "../lib/clips";
import { isPublishable } from "../lib/studio";
import { resolveNativePlaybackUrl } from "../lib/video-player";

describe("R2 clip delivery & AI clip parity", () => {
  it("prefers direct R2 playbackUrl over Mux HLS", () => {
    expect(
      resolveNativePlaybackUrl(
        {
          muxPlaybackId: "mux_123",
          playbackUrl: "https://api.rallycasts.com/clips/vid_1/clip.mp4",
        },
        "tok_abc"
      )
    ).toBe("https://api.rallycasts.com/clips/vid_1/clip.mp4");
  });

  it("falls back to Mux HLS with and without signed token", () => {
    expect(
      resolveNativePlaybackUrl({
        muxPlaybackId: "mux_123",
        playbackUrl: null,
      })
    ).toBe("https://stream.mux.com/mux_123.m3u8");

    expect(
      resolveNativePlaybackUrl(
        {
          muxPlaybackId: "mux_123",
          playbackUrl: undefined,
        },
        "signed token/1"
      )
    ).toBe("https://stream.mux.com/mux_123.m3u8?token=signed%20token%2F1");
  });

  it("returns empty string when neither R2 playbackUrl nor Mux playbackId exists", () => {
    expect(resolveNativePlaybackUrl(null)).toBe("");
    expect(resolveNativePlaybackUrl(undefined)).toBe("");
    expect(resolveNativePlaybackUrl({ muxPlaybackId: null, playbackUrl: "" })).toBe("");
  });

  it("marks R2-exported clips as publishable when muxPlaybackId is null", () => {
    expect(
      isPublishable({
        id: "vid_1",
        muxPlaybackId: null,
        playbackUrl: "https://api.rallycasts.com/clips/vid_1/clip.mp4",
        status: "ready",
        title: "Winning dink",
      })
    ).toBe(true);

    expect(
      isPublishable({
        id: "vid_2",
        muxPlaybackId: null,
        playbackUrl: null,
        status: "ready",
        title: "Missing media",
      })
    ).toBe(false);

    expect(
      isPublishable({
        id: "vid_3",
        muxPlaybackId: null,
        playbackUrl: "https://api.rallycasts.com/clips/vid_3/clip.mp4",
        status: "processing",
        title: "Still processing",
      })
    ).toBe(false);
  });

  it("hides dismissed rallies in Studio and excludes accepted rallies from Prev/Next navigation", () => {
    const makeSuggestion = (
      id: string,
      status: VideoSuggestedClip["status"],
      clipVideoId: string | null = null
    ): VideoSuggestedClip => ({
      clipVideoId,
      createdAt: "2027-01-01T00:00:00.000Z",
      endSeconds: 45,
      id,
      label: `Rally ${id}`,
      score: 0.9,
      source: "gemini",
      startSeconds: 15,
      status,
      updatedAt: "2027-01-01T00:00:00.000Z",
      videoId: "vid_src",
    });

    const all = [
      makeSuggestion("s1", "suggested"),
      makeSuggestion("s2", "accepted", "clip_2"),
      makeSuggestion("s3", "dismissed"),
    ];

    expect(visibleSuggestions(all).map((c) => c.id)).toEqual(["s1", "s2"]);
    expect(suggestedRallies(all).map((c) => c.id)).toEqual(["s1"]);
  });
});
