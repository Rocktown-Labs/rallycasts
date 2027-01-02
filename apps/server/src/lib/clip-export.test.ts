import { createDb } from "@rallycaststv/db";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import app from "../index";
import { exportClipToR2, swapClipOffMux } from "./clip-export";

const signUp = async (name: string) => {
  const username = `${name.toLowerCase().replaceAll(" ", "")}${crypto
    .randomUUID()
    .slice(0, 8)}`;
  const response = await app.request(
    "/api/auth/sign-up/email",
    {
      body: JSON.stringify({
        email: `${username}@example.com`,
        name,
        password: "password-12345678",
        username,
      }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    },
    env
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { user: { id: string } };
  return body.user.id;
};

interface SeedClipOptions {
  muxAssetId?: string;
  muxPlaybackId?: null | string;
  muxStatus?: string;
  r2Key?: null | string;
  sourceVideoId?: null | string;
  status?: string;
  thumbnailTimeSeconds?: null | number;
  thumbnailUrl?: null | string;
  visibility?: string;
}

const seedClip = async (
  ownerUserId: string,
  videoId: string,
  options: SeedClipOptions = {}
) => {
  const sourceVideoId =
    options.sourceVideoId === undefined
      ? "source-video"
      : options.sourceVideoId;
  if (sourceVideoId) {
    await env.DB.prepare(
      "insert or ignore into video (id, owner_user_id, title, status, visibility) values (?, ?, 'Source match', 'ready', 'private')"
    )
      .bind(sourceVideoId, ownerUserId)
      .run();
  }
  await env.DB.prepare(
    "insert into video (id, owner_user_id, title, status, visibility, media_type, source_video_id, mux_asset_id, mux_playback_id, mux_playback_policy, mux_status, mux_upload_id, r2_key, thumbnail_url, thumbnail_time_seconds) values (?, ?, 'Clip', ?, ?, 'short', ?, ?, ?, 'public', ?, ?, ?, ?, ?)"
  )
    .bind(
      videoId,
      ownerUserId,
      options.status ?? "ready",
      options.visibility ?? "public",
      sourceVideoId,
      options.muxAssetId === undefined
        ? `asset-${videoId}`
        : options.muxAssetId,
      options.muxPlaybackId === undefined
        ? `playback-${videoId}`
        : options.muxPlaybackId,
      options.muxStatus ?? "ready",
      `upload-${videoId}`,
      options.r2Key === undefined ? null : options.r2Key,
      options.thumbnailUrl === undefined ? null : options.thumbnailUrl,
      options.thumbnailTimeSeconds === undefined
        ? 2
        : options.thumbnailTimeSeconds
    )
    .run();
};

const clipMessage = (videoId: string) => ({
  muxAssetId: `asset-${videoId}`,
  muxPlaybackId: `playback-${videoId}`,
  videoId,
});

const mockExportFetch = (playbackId: string, assetId: string) => {
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === `https://stream.mux.com/${playbackId}/highest.mp4`) {
        return Promise.resolve(
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array([1, 2, 3]));
                controller.enqueue(new Uint8Array([4, 5, 6]));
                controller.close();
              },
            }),
            {
              headers: {
                "Content-Length": "6",
                "Content-Type": "video/mp4",
              },
              status: 200,
            }
          )
        );
      }
      if (url === `https://image.mux.com/${playbackId}/thumbnail.webp?time=2`) {
        return Promise.resolve(
          new Response(new Uint8Array([10, 11, 12]), {
            headers: { "Content-Type": "image/webp" },
            status: 200,
          })
        );
      }
      if (
        url ===
        `https://image.mux.com/${playbackId}/animated.webp?width=640&fps=12`
      ) {
        return Promise.resolve(
          new Response(new Uint8Array([20, 21, 22]), {
            headers: { "Content-Type": "image/webp" },
            status: 200,
          })
        );
      }
      if (
        url === `https://api.mux.com/video/v1/assets/${assetId}` &&
        method === "DELETE"
      ) {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return Promise.resolve(new Response("not found", { status: 404 }));
    });
  return fetchMock;
};

const readBucketBytes = async (key: string) => {
  const object = await env.MEDIA_BUCKET.get(key);
  return object ? new Uint8Array(await object.arrayBuffer()) : null;
};

describe("exportClipToR2", () => {
  afterEach(() => vi.restoreAllMocks());

  it("streams the clip, uploads preview assets, swaps D1 atomically and deletes Mux", async () => {
    const ownerUserId = await signUp("Clip Export Owner");
    const videoId = `clip-export-${crypto.randomUUID()}`;
    await seedClip(ownerUserId, videoId);
    const fetchMock = mockExportFetch(
      `playback-${videoId}`,
      `asset-${videoId}`
    );

    await exportClipToR2(env, createDb(env.DB), clipMessage(videoId));

    const clipKey = `clips/${videoId}/clip.mp4`;
    const thumbKey = `clips/${videoId}/thumbnail.webp`;
    const animatedKey = `clips/${videoId}/animated.webp`;
    expect(await readBucketBytes(clipKey)).toEqual(
      new Uint8Array([1, 2, 3, 4, 5, 6])
    );
    expect(await readBucketBytes(thumbKey)).toEqual(
      new Uint8Array([10, 11, 12])
    );
    expect(await readBucketBytes(animatedKey)).toEqual(
      new Uint8Array([20, 21, 22])
    );

    await Promise.all(
      [clipKey, thumbKey, animatedKey].map(async (key) => {
        const stored = await env.MEDIA_BUCKET.head(key);
        expect(stored?.httpMetadata?.cacheControl).toBe(
          "public, max-age=0, must-revalidate"
        );
      })
    );
    const clipMeta = await env.MEDIA_BUCKET.head(clipKey);
    expect(clipMeta?.httpMetadata?.contentType).toBe("video/mp4");
    const thumbMeta = await env.MEDIA_BUCKET.head(thumbKey);
    expect(thumbMeta?.httpMetadata?.contentType).toBe("image/webp");

    const stored = await env.DB.prepare(
      "select mux_asset_id, mux_playback_id, mux_playback_policy, mux_status, mux_upload_id, r2_key, thumbnail_url from video where id = ?"
    )
      .bind(videoId)
      .first<{
        mux_asset_id: null | string;
        mux_playback_id: null | string;
        mux_playback_policy: null | string;
        mux_status: null | string;
        mux_upload_id: null | string;
        r2_key: null | string;
        thumbnail_url: null | string;
      }>();
    expect(stored).toEqual({
      mux_asset_id: null,
      mux_playback_id: null,
      mux_playback_policy: null,
      mux_status: "r2_exported",
      mux_upload_id: null,
      r2_key: clipKey,
      thumbnail_url: `http://localhost:3000/${thumbKey}`,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      `https://stream.mux.com/playback-${videoId}/highest.mp4`,
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      `https://api.mux.com/video/v1/assets/asset-${videoId}`,
      expect.objectContaining({ method: "DELETE" })
    );

    // Idempotent: a second delivery is a no-op.
    const callsBefore = fetchMock.mock.calls.length;
    await exportClipToR2(env, createDb(env.DB), clipMessage(videoId));
    expect(fetchMock.mock.calls.length).toBe(callsBefore);
  });

  it("preserves an existing thumbnail while still uploading the fallback poster", async () => {
    const ownerUserId = await signUp("Clip Thumb Owner");
    const videoId = `clip-thumb-${crypto.randomUUID()}`;
    const thumbnailUrl = `https://media.example.com/clips/${videoId}/custom.webp`;
    await seedClip(ownerUserId, videoId, { thumbnailUrl });
    const fetchMock = mockExportFetch(
      `playback-${videoId}`,
      `asset-${videoId}`
    );

    await exportClipToR2(env, createDb(env.DB), clipMessage(videoId));

    expect(
      await env.MEDIA_BUCKET.head(`clips/${videoId}/thumbnail.webp`)
    ).not.toBeNull();
    expect(
      fetchMock.mock.calls.some((call) =>
        String(call[0]).includes("/thumbnail.webp")
      )
    ).toBe(true);
    const stored = await env.DB.prepare(
      "select thumbnail_url from video where id = ?"
    )
      .bind(videoId)
      .first<{ thumbnail_url: string }>();
    expect(stored?.thumbnail_url).toBe(thumbnailUrl);
  });

  it("uses a single put for small unknown-length clips", async () => {
    const ownerUserId = await signUp("Clip Buffer Owner");
    const videoId = `clip-buffer-${crypto.randomUUID()}`;
    await seedClip(ownerUserId, videoId, {
      thumbnailUrl: "https://media.example.com/existing.webp",
    });
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation((input, init) => {
        const url = String(input);
        if (url.endsWith("/highest.mp4")) {
          return Promise.resolve(
            new Response(new Uint8Array([9, 8, 7, 6]), { status: 200 })
          );
        }
        if (url.includes("/animated.webp")) {
          return Promise.resolve(new Response("no", { status: 500 }));
        }
        if (url.includes("api.mux.com") && init?.method === "DELETE") {
          return Promise.resolve(new Response(null, { status: 204 }));
        }
        return Promise.resolve(new Response("not found", { status: 404 }));
      });

    await exportClipToR2(env, createDb(env.DB), clipMessage(videoId));

    expect(await readBucketBytes(`clips/${videoId}/clip.mp4`)).toEqual(
      new Uint8Array([9, 8, 7, 6])
    );
    expect(fetchMock).toHaveBeenCalled();
  });

  it("streams large unknown-length clips through multipart upload", async () => {
    const ownerUserId = await signUp("Clip Multipart Owner");
    const videoId = `clip-multipart-${crypto.randomUUID()}`;
    await seedClip(ownerUserId, videoId, {
      thumbnailUrl: "https://media.example.com/existing.webp",
    });
    const chunkSize = 1024 * 1024;
    const chunkCount = 6;
    const createMultipartSpy = vi.spyOn(
      env.MEDIA_BUCKET,
      "createMultipartUpload"
    );
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith("/highest.mp4")) {
        return Promise.resolve(
          new Response(
            new ReadableStream({
              start(controller) {
                for (let index = 0; index < chunkCount; index += 1) {
                  controller.enqueue(new Uint8Array(chunkSize).fill(index + 1));
                }
                controller.close();
              },
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes("/animated.webp")) {
        return Promise.resolve(new Response("no", { status: 500 }));
      }
      if (url.includes("api.mux.com") && init?.method === "DELETE") {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return Promise.resolve(new Response("not found", { status: 404 }));
    });

    await exportClipToR2(env, createDb(env.DB), clipMessage(videoId));

    const bytes = await readBucketBytes(`clips/${videoId}/clip.mp4`);
    expect(createMultipartSpy).toHaveBeenCalledTimes(1);
    expect(bytes?.byteLength).toBe(chunkCount * chunkSize);
    expect(bytes?.[0]).toBe(1);
    expect(bytes?.[5 * chunkSize]).toBe(chunkCount);
  });

  it("rejects clips larger than 100MB without uploading", async () => {
    const ownerUserId = await signUp("Clip Oversized Owner");
    const videoId = `clip-oversized-${crypto.randomUUID()}`;
    await seedClip(ownerUserId, videoId);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(new ReadableStream(), {
        headers: { "Content-Length": String(100 * 1024 * 1024 + 1) },
        status: 200,
      })
    );

    await expect(
      exportClipToR2(env, createDb(env.DB), clipMessage(videoId))
    ).rejects.toThrow("oversized");
    expect(await env.MEDIA_BUCKET.head(`clips/${videoId}/clip.mp4`)).toBeNull();
    const stored = await env.DB.prepare(
      "select r2_key, mux_asset_id from video where id = ?"
    )
      .bind(videoId)
      .first<{ mux_asset_id: string; r2_key: null | string }>();
    expect(stored).toEqual({
      mux_asset_id: `asset-${videoId}`,
      r2_key: null,
    });
  });

  it("cleans up uploaded objects when a fetch aborts or fails mid-export", async () => {
    const ownerUserId = await signUp("Clip Abort Owner");
    const videoId = `clip-abort-${crypto.randomUUID()}`;
    await seedClip(ownerUserId, videoId);
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith("/highest.mp4")) {
        return Promise.resolve(
          new Response(new Uint8Array([1, 2, 3]), {
            headers: { "Content-Length": "3" },
            status: 200,
          })
        );
      }
      if (url.includes("/thumbnail.webp")) {
        return Promise.reject(new Error("The operation was aborted."));
      }
      return Promise.resolve(new Response("unexpected", { status: 500 }));
    });

    await expect(
      exportClipToR2(env, createDb(env.DB), clipMessage(videoId))
    ).rejects.toThrow("aborted");
    expect(await env.MEDIA_BUCKET.head(`clips/${videoId}/clip.mp4`)).toBeNull();
    const stored = await env.DB.prepare(
      "select r2_key, mux_asset_id, mux_status from video where id = ?"
    )
      .bind(videoId)
      .first<{
        mux_asset_id: string;
        mux_status: string;
        r2_key: null | string;
      }>();
    expect(stored).toEqual({
      mux_asset_id: `asset-${videoId}`,
      mux_status: "ready",
      r2_key: null,
    });
  });

  it("removes uploaded R2 objects when the conditional update loses a race", async () => {
    const ownerUserId = await signUp("Clip Race Owner");
    const videoId = `clip-race-${crypto.randomUUID()}`;
    await seedClip(ownerUserId, videoId, {
      thumbnailUrl: "https://media.example.com/existing.webp",
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/highest.mp4")) {
        return new Response(new Uint8Array([1, 2, 3]), {
          headers: { "Content-Length": "3" },
          status: 200,
        });
      }
      if (url.includes("/animated.webp")) {
        await env.DB.prepare(
          "update video set visibility = 'private' where id = ?"
        )
          .bind(videoId)
          .run();
        return new Response("no", { status: 500 });
      }
      if (url.includes("api.mux.com") && init?.method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      return new Response("unexpected", { status: 500 });
    });

    await exportClipToR2(env, createDb(env.DB), clipMessage(videoId));

    expect(await env.MEDIA_BUCKET.head(`clips/${videoId}/clip.mp4`)).toBeNull();
    const stored = await env.DB.prepare(
      "select visibility, r2_key from video where id = ?"
    )
      .bind(videoId)
      .first<{ r2_key: null | string; visibility: string }>();
    expect(stored).toEqual({ r2_key: null, visibility: "private" });
  });

  it("does not let a stale-claim worker commit the R2 swap", async () => {
    const ownerUserId = await signUp("Clip Stale Claim Owner");
    const videoId = `clip-stale-claim-${crypto.randomUUID()}`;
    const winningClaim = `r2_exporting:${Date.now() + 600_000}:winner`;
    await seedClip(ownerUserId, videoId, { muxStatus: winningClaim });

    const swapped = await swapClipOffMux(createDb(env.DB), {
      claimValue: `r2_exporting:${Date.now() - 600_000}:stale`,
      clipKey: `clips/${videoId}/clip.mp4`,
      env,
      muxAssetId: `asset-${videoId}`,
      nextThumbnailUrl: null,
      videoId,
    });

    expect(swapped).toBe(false);
    const stored = await env.DB.prepare(
      "select mux_asset_id, mux_status, r2_key from video where id = ?"
    )
      .bind(videoId)
      .first<{
        mux_asset_id: string;
        mux_status: string;
        r2_key: null | string;
      }>();
    expect(stored).toEqual({
      mux_asset_id: `asset-${videoId}`,
      mux_status: winningClaim,
      r2_key: null,
    });
  });

  it("lets only one concurrent export write deterministic keys and swap the row", async () => {
    const ownerUserId = await signUp("Clip Concurrent Owner");
    const videoId = `clip-concurrent-${crypto.randomUUID()}`;
    await seedClip(ownerUserId, videoId);
    const fetchMock = mockExportFetch(
      `playback-${videoId}`,
      `asset-${videoId}`
    );

    const outcomes = await Promise.all([
      exportClipToR2(env, createDb(env.DB), clipMessage(videoId)),
      exportClipToR2(env, createDb(env.DB), clipMessage(videoId)),
      exportClipToR2(env, createDb(env.DB), clipMessage(videoId)),
    ]);

    expect(
      outcomes.filter((outcome) => outcome.status === "exported")
    ).toHaveLength(1);
    expect(
      fetchMock.mock.calls.filter((call) =>
        String(call[0]).endsWith("/highest.mp4")
      )
    ).toHaveLength(1);
    expect(
      fetchMock.mock.calls.filter(
        (call) =>
          String(call[0]).includes("api.mux.com") &&
          call[1]?.method === "DELETE"
      )
    ).toHaveLength(1);
    expect(await readBucketBytes(`clips/${videoId}/clip.mp4`)).toEqual(
      new Uint8Array([1, 2, 3, 4, 5, 6])
    );
    const stored = await env.DB.prepare(
      "select mux_status, r2_key from video where id = ?"
    )
      .bind(videoId)
      .first<{ mux_status: string; r2_key: null | string }>();
    expect(stored).toEqual({
      mux_status: "r2_exported",
      r2_key: `clips/${videoId}/clip.mp4`,
    });
  });

  it("leaves objects alone when another execution holds a fresh export claim", async () => {
    const ownerUserId = await signUp("Clip Claim Owner");
    const videoId = `clip-claim-${crypto.randomUUID()}`;
    await seedClip(ownerUserId, videoId, {
      muxStatus: `r2_exporting:${Date.now() + 600_000}:other`,
    });
    const clipKey = `clips/${videoId}/clip.mp4`;
    await env.MEDIA_BUCKET.put(clipKey, "winner-bytes", {
      httpMetadata: { contentType: "video/mp4" },
    });
    const fetchMock = vi.spyOn(globalThis, "fetch");

    const outcome = await exportClipToR2(
      env,
      createDb(env.DB),
      clipMessage(videoId)
    );

    expect(outcome).toEqual({
      retryAfterSeconds: expect.any(Number),
      status: "retry",
    });
    if (outcome.status === "retry") {
      expect(outcome.retryAfterSeconds).toBeGreaterThan(0);
      expect(outcome.retryAfterSeconds).toBeLessThanOrEqual(901);
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await readBucketBytes(clipKey)).not.toBeNull();
    const stored = await env.DB.prepare(
      "select mux_status, r2_key from video where id = ?"
    )
      .bind(videoId)
      .first<{ mux_status: string; r2_key: null | string }>();
    expect(stored?.r2_key).toBeNull();
    expect(stored?.mux_status).toContain("r2_exporting:");
  });

  it("does nothing for ineligible or already exported rows", async () => {
    const ownerUserId = await signUp("Clip Noop Owner");
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const cases: { messageId: string; videoId: string }[] = [];

    const deletedId = `clip-deleted-${crypto.randomUUID()}`;
    await seedClip(ownerUserId, deletedId, { status: "deleted" });
    cases.push({ messageId: deletedId, videoId: deletedId });

    const rawId = `clip-raw-${crypto.randomUUID()}`;
    await seedClip(ownerUserId, rawId, { sourceVideoId: null });
    cases.push({ messageId: rawId, videoId: rawId });

    const privateId = `clip-private-${crypto.randomUUID()}`;
    await seedClip(ownerUserId, privateId, { visibility: "private" });
    cases.push({ messageId: privateId, videoId: privateId });

    const r2Id = `clip-r2-${crypto.randomUUID()}`;
    await seedClip(ownerUserId, r2Id, { r2Key: `clips/${r2Id}/clip.mp4` });
    cases.push({ messageId: r2Id, videoId: r2Id });

    const mismatchId = `clip-mismatch-${crypto.randomUUID()}`;
    await seedClip(ownerUserId, mismatchId);
    cases.push({ messageId: mismatchId, videoId: mismatchId });

    await exportClipToR2(env, createDb(env.DB), {
      muxAssetId: "missing-asset",
      muxPlaybackId: "missing-playback",
      videoId: `missing-${crypto.randomUUID()}`,
    });
    await Promise.all(
      cases.map((entry) =>
        exportClipToR2(env, createDb(env.DB), {
          muxAssetId:
            entry.videoId === mismatchId
              ? "different-asset"
              : `asset-${entry.videoId}`,
          muxPlaybackId: `playback-${entry.videoId}`,
          videoId: entry.videoId,
        })
      )
    );

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
