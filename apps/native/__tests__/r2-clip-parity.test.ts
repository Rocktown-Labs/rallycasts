// @ts-expect-error -- bun:test types are provided at runtime by Bun
import { describe, expect, it } from "bun:test";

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
});
