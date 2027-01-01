import { describe, expect, it } from "vitest";

import {
  hasPlayableVideo,
  isR2ClipUrl,
  resolveHoverPreviewUrl,
  resolveVideoPlayback,
} from "./video-media";

const r2Url = "https://api.rallycasts.com/clips/vid_1/clip.mp4";

describe("resolveVideoPlayback", () => {
  it("prefers the R2 clip file", () => {
    expect(
      resolveVideoPlayback({ muxPlaybackId: "mux1", playbackUrl: r2Url })
    ).toEqual({ kind: "r2", url: r2Url });
  });

  it("falls back to Mux", () => {
    expect(
      resolveVideoPlayback({ muxPlaybackId: "mux1", playbackUrl: null })
    ).toEqual({ kind: "mux", playbackId: "mux1" });
  });

  it("returns null with nothing to play", () => {
    expect(resolveVideoPlayback({ muxPlaybackId: null })).toBeNull();
    expect(resolveVideoPlayback({ playbackUrl: "  " })).toBeNull();
    expect(resolveVideoPlayback(null)).toBeNull();
  });
});

describe("isR2ClipUrl", () => {
  it("detects clip files", () => {
    expect(isR2ClipUrl(r2Url)).toBe(true);
    expect(isR2ClipUrl("https://cdn.example.com/raw/file.MP4")).toBe(true);
    expect(isR2ClipUrl("/clips/vid_1/clip.mp4")).toBe(true);
  });

  it("rejects Mux HLS and empty values", () => {
    expect(isR2ClipUrl("https://stream.mux.com/abc.m3u8?token=xyz")).toBe(
      false
    );
    expect(isR2ClipUrl(null)).toBe(false);
    expect(isR2ClipUrl("")).toBe(false);
  });
});

describe("resolveHoverPreviewUrl", () => {
  it("prefers the R2 preview", () => {
    expect(
      resolveHoverPreviewUrl({
        muxPlaybackId: "mux1",
        previewUrl: "https://api.rallycasts.com/clips/vid_1/animated.webp",
      })
    ).toBe("https://api.rallycasts.com/clips/vid_1/animated.webp");
  });

  it("falls back to Mux animated.webp with an encoded id", () => {
    expect(resolveHoverPreviewUrl({ muxPlaybackId: "a/b" })).toBe(
      "https://image.mux.com/a%2Fb/animated.webp?width=640&fps=12"
    );
  });

  it("returns null without a source", () => {
    expect(resolveHoverPreviewUrl({})).toBeNull();
  });
});

describe("hasPlayableVideo", () => {
  it("is true for R2 or Mux", () => {
    expect(hasPlayableVideo({ playbackUrl: r2Url })).toBe(true);
    expect(hasPlayableVideo({ muxPlaybackId: "mux1" })).toBe(true);
    expect(hasPlayableVideo({})).toBe(false);
  });
});
