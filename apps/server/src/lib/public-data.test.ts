import { describe, expect, it } from "vitest";

import { resolveMediaBaseUrl, toPublicVideo } from "./public-data";

const baseRecord = {
  clipEndSeconds: 20,
  clipStartSeconds: 5,
  createdAt: new Date("2027-01-01T00:00:00.000Z"),
  editRecipe: '{"version":1}',
  id: "clip-1",
  mediaType: "short",
  muxAssetId: "asset-1",
  muxPlaybackId: "playback-1",
  muxPlaybackPolicy: "public",
  muxStatus: "r2_exported",
  muxUploadId: "upload-1",
  ownerUserId: "owner-1",
  r2Key: "clips/clip-1/clip.mp4",
  sourceVideoId: "source-1",
  status: "ready",
  thumbnailTimeSeconds: 1,
  thumbnailUrl: "http://localhost:3000/clips/clip-1/thumbnail.webp",
  title: "Match point",
  viewCount: 3,
  visibility: "public",
};

describe("resolveMediaBaseUrl", () => {
  it("trims trailing slashes", () => {
    expect(
      resolveMediaBaseUrl({ BETTER_AUTH_URL: "https://api.example.com///" })
    ).toBe("https://api.example.com");
    expect(resolveMediaBaseUrl({})).toBe("");
  });
});

describe("toPublicVideo", () => {
  it("exposes R2 clip playback and preview URLs while hiding internal fields", () => {
    const video = toPublicVideo(
      baseRecord,
      "https://api.example.com"
    ) as Record<string, unknown>;
    expect(video).toMatchObject({
      playbackUrl: "https://api.example.com/clips/clip-1/clip.mp4",
      previewUrl: "https://api.example.com/clips/clip-1/animated.webp",
      slug: "match-point-clip-1",
      thumbnailUrl: "http://localhost:3000/clips/clip-1/thumbnail.webp",
      viewsCount: 3,
    });
    for (const hidden of [
      "editRecipe",
      "muxAssetId",
      "muxPlaybackId",
      "muxPlaybackPolicy",
      "muxStatus",
      "muxUploadId",
      "r2Key",
      "thumbnailTimeSeconds",
    ]) {
      expect(video).not.toHaveProperty(hidden);
    }
  });

  it("falls back to the R2 thumbnail URL when no thumbnail is stored", () => {
    const video = toPublicVideo(
      { ...baseRecord, thumbnailUrl: null },
      "https://api.example.com"
    ) as Record<string, unknown>;
    expect(video.thumbnailUrl).toBe(
      "https://api.example.com/clips/clip-1/thumbnail.webp"
    );
  });

  it("keeps the Mux playback fields for public-policy non-R2 videos", () => {
    const video = toPublicVideo(
      {
        ...baseRecord,
        r2Key: "private/r2-key",
        thumbnailUrl: null,
      },
      "https://api.example.com"
    ) as Record<string, unknown>;
    expect(video).toMatchObject({
      muxPlaybackId: "playback-1",
      thumbnailUrl: "https://image.mux.com/playback-1/thumbnail.webp?time=1",
    });
    expect(video).not.toHaveProperty("playbackUrl");
    expect(video).not.toHaveProperty("previewUrl");
    expect(video).not.toHaveProperty("r2Key");
    expect(video).not.toHaveProperty("muxAssetId");
  });

  it("does not expose R2 URLs or Mux internals for non-public videos", () => {
    const video = toPublicVideo(
      { ...baseRecord, muxPlaybackPolicy: "signed", visibility: "private" },
      "https://api.example.com"
    ) as Record<string, unknown>;
    expect(video).not.toHaveProperty("playbackUrl");
    expect(video).not.toHaveProperty("previewUrl");
    expect(video).not.toHaveProperty("muxPlaybackId");
    expect(video).not.toHaveProperty("thumbnailUrl");
    expect(video).not.toHaveProperty("r2Key");
  });

  it("does not expose R2 URLs for non-clip R2 keys", () => {
    const video = toPublicVideo(
      {
        ...baseRecord,
        muxPlaybackPolicy: "signed",
        r2Key: "videos/clip-1.mp4",
      },
      "https://api.example.com"
    ) as Record<string, unknown>;
    expect(video).not.toHaveProperty("playbackUrl");
    expect(video).not.toHaveProperty("previewUrl");
    expect(video).not.toHaveProperty("muxPlaybackId");
    expect(video).not.toHaveProperty("r2Key");
  });
});
