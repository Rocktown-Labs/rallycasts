import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import app from "../index";
import { signPrivateClipToken } from "../lib/clip-media";

const createOwner = async () => {
  const username = `clipmedia${crypto.randomUUID().slice(0, 8)}`;
  const response = await app.request(
    "/api/auth/sign-up/email",
    {
      body: JSON.stringify({
        email: `${username}@example.com`,
        name: "Clip Media Owner",
        password: "password-12345678",
        username,
      }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    },
    env
  );
  expect(response.status).toBe(200);
  const cookie = response.headers.get("set-cookie") ?? "";
  expect(cookie).toBeTruthy();
  const body = (await response.json()) as { user: { id: string } };
  return { cookie, id: body.user.id };
};

const markEmailVerified = async (userId: string) => {
  await env.DB.prepare("update user set email_verified = 1 where id = ?")
    .bind(userId)
    .run();
};

interface ClipRowOptions {
  ownerUserId?: string;
  r2Key?: null | string;
  status?: string;
  visibility?: string;
}

const seedClipRow = async (videoId: string, options: ClipRowOptions = {}) => {
  let ownerId = options.ownerUserId;
  if (!ownerId) {
    const owner = await createOwner();
    ownerId = owner.id;
  }
  const r2Key =
    options.r2Key === undefined ? `clips/${videoId}/clip.mp4` : options.r2Key;
  await env.DB.prepare(
    "insert into video (id, owner_user_id, title, status, visibility, media_type, r2_key) values (?, ?, 'Media clip', ?, ?, 'short', ?)"
  )
    .bind(
      videoId,
      ownerId,
      options.status ?? "ready",
      options.visibility ?? "public",
      r2Key
    )
    .run();
  return ownerId;
};

const putClip = async (
  videoId: string,
  bytes = "0123456789",
  options: ClipRowOptions = {}
) => {
  const ownerUserId = await seedClipRow(videoId, options);
  const key = `clips/${videoId}/clip.mp4`;
  await env.MEDIA_BUCKET.put(key, bytes, {
    httpMetadata: {
      cacheControl: "public, max-age=0, must-revalidate",
      contentType: "video/mp4",
    },
  });
  const stored = await env.MEDIA_BUCKET.head(key);
  return { etag: stored?.httpEtag ?? "", key, ownerUserId };
};

const expectClipTokenStatus = async (
  videoId: string,
  token: string,
  expectedStatus = 404
) => {
  const response = await app.request(
    `/clips/${videoId}/clip.mp4?token=${encodeURIComponent(token)}`,
    {},
    env
  );
  expect(response.status, token).toBe(expectedStatus);
  if (expectedStatus === 404) {
    expect(response.headers.get("Cache-Control"), token).toBe("no-store");
  }
};

const expectPrivateClipCache = (response: Response, label: string) => {
  expect(response.headers.get("Cache-Control"), label).toBe(
    "private, no-store"
  );
};

describe("/clips media route", () => {
  it("serves full clips and HEAD with revocation-safe cross-origin headers", async () => {
    const videoId = `media-full-${crypto.randomUUID()}`;
    const { etag } = await putClip(videoId);

    const response = await app.request(`/clips/${videoId}/clip.mp4`, {}, env);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("0123456789");
    expect(response.headers.get("Content-Length")).toBe("10");
    expect(response.headers.get("Content-Type")).toBe("video/mp4");
    expect(response.headers.get("Accept-Ranges")).toBe("bytes");
    expect(response.headers.get("ETag")).toBe(etag);
    expect(response.headers.get("ETag")).toMatch(/^".+"$/u);
    expect(response.headers.get("Cache-Control")).toBe(
      "public, max-age=0, must-revalidate"
    );
    expect(response.headers.get("Cross-Origin-Resource-Policy")).toBe(
      "cross-origin"
    );
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.get("Access-Control-Expose-Headers")).toBe(
      "Accept-Ranges, Content-Disposition, Content-Length, Content-Range, Content-Type, ETag"
    );
    expect(response.headers.get("Content-Disposition")).toBeNull();

    const head = await app.request(
      `/clips/${videoId}/clip.mp4`,
      { method: "HEAD" },
      env
    );
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    expect(head.headers.get("Content-Length")).toBe("10");
    expect(head.headers.get("Content-Type")).toBe("video/mp4");
    expect(head.headers.get("Accept-Ranges")).toBe("bytes");
    expect(head.headers.get("ETag")).toBe(etag);
    expect(head.headers.get("Cross-Origin-Resource-Policy")).toBe(
      "cross-origin"
    );
  });

  it("sets Content-Disposition only when download=1 is requested for clips", async () => {
    const videoId = `media-download-${crypto.randomUUID()}`;
    await putClip(videoId);
    const expected = `attachment; filename="rallycasts-${videoId}.mp4"`;

    const download = await app.request(
      `/clips/${videoId}/clip.mp4?download=1`,
      {},
      env
    );
    expect(download.status).toBe(200);
    expect(download.headers.get("Content-Disposition")).toBe(expected);
    expect(await download.text()).toBe("0123456789");

    const ranged = await app.request(
      `/clips/${videoId}/clip.mp4?download=1`,
      { headers: { Range: "bytes=0-1" } },
      env
    );
    expect(ranged.status).toBe(206);
    expect(ranged.headers.get("Content-Disposition")).toBe(expected);

    const inline = await app.request(`/clips/${videoId}/clip.mp4`, {}, env);
    expect(inline.status).toBe(200);
    expect(inline.headers.get("Content-Disposition")).toBeNull();
    expect(await inline.text()).toBe("0123456789");

    await env.MEDIA_BUCKET.put(`clips/${videoId}/thumbnail.webp`, "webp", {
      httpMetadata: { contentType: "image/webp" },
    });
    const thumbnail = await app.request(
      `/clips/${videoId}/thumbnail.webp?download=1`,
      {},
      env
    );
    expect(thumbnail.status).toBe(200);
    expect(thumbnail.headers.get("Content-Disposition")).toBeNull();
  });

  it("serves strict 206 byte ranges including bytes=0-1", async () => {
    const videoId = `media-range-${crypto.randomUUID()}`;
    await putClip(videoId);

    const first = await app.request(
      `/clips/${videoId}/clip.mp4`,
      { headers: { Range: "bytes=0-1" } },
      env
    );
    expect(first.status).toBe(206);
    expect(await first.text()).toBe("01");
    expect(first.headers.get("Content-Range")).toBe("bytes 0-1/10");
    expect(first.headers.get("Content-Length")).toBe("2");
    expect(first.headers.get("Content-Type")).toBe("video/mp4");

    const openEnded = await app.request(
      `/clips/${videoId}/clip.mp4`,
      { headers: { Range: "bytes=2-" } },
      env
    );
    expect(openEnded.status).toBe(206);
    expect(await openEnded.text()).toBe("23456789");
    expect(openEnded.headers.get("Content-Range")).toBe("bytes 2-9/10");

    const suffix = await app.request(
      `/clips/${videoId}/clip.mp4`,
      { headers: { Range: "bytes=-3" } },
      env
    );
    expect(suffix.status).toBe(206);
    expect(await suffix.text()).toBe("789");
    expect(suffix.headers.get("Content-Range")).toBe("bytes 7-9/10");

    const clamped = await app.request(
      `/clips/${videoId}/clip.mp4`,
      { headers: { Range: "bytes=4-999" } },
      env
    );
    expect(clamped.status).toBe(206);
    expect(await clamped.text()).toBe("456789");
    expect(clamped.headers.get("Content-Range")).toBe("bytes 4-9/10");
  });

  it("returns 206 for bytes=0- even after a full GET populated the cache", async () => {
    const videoId = `media-fullspan-${crypto.randomUUID()}`;
    await putClip(videoId);

    const full = await app.request(`/clips/${videoId}/clip.mp4`, {}, env);
    expect(full.status).toBe(200);
    expect(await full.text()).toBe("0123456789");

    const ranged = await app.request(
      `/clips/${videoId}/clip.mp4`,
      { headers: { Range: "bytes=0-" } },
      env
    );
    expect(ranged.status).toBe(206);
    expect(await ranged.text()).toBe("0123456789");
    expect(ranged.headers.get("Content-Range")).toBe("bytes 0-9/10");
    expect(ranged.headers.get("Content-Length")).toBe("10");
  });

  it("revokes anonymous media when a clip stops being public or is deleted", async () => {
    const videoId = `media-revoke-${crypto.randomUUID()}`;
    await putClip(videoId);

    const publicResponse = await app.request(
      `/clips/${videoId}/clip.mp4`,
      {},
      env
    );
    expect(publicResponse.status).toBe(200);

    const expectHiddenWhen = async (visibility: string) => {
      await env.DB.prepare("update video set visibility = ? where id = ?")
        .bind(visibility, videoId)
        .run();
      const hidden = await app.request(`/clips/${videoId}/clip.mp4`, {}, env);
      expect(hidden.status, visibility).toBe(404);
      expect(hidden.headers.get("Cache-Control")).toBe("no-store");
      const head = await app.request(
        `/clips/${videoId}/clip.mp4`,
        { method: "HEAD" },
        env
      );
      expect(head.status, visibility).toBe(404);
    };
    await expectHiddenWhen("private");
    await expectHiddenWhen("friends");

    await env.DB.prepare(
      "update video set visibility = 'public', status = 'deleted' where id = ?"
    )
      .bind(videoId)
      .run();
    const deleted = await app.request(`/clips/${videoId}/clip.mp4`, {}, env);
    expect(deleted.status).toBe(404);

    await env.DB.prepare("update video set status = 'ready' where id = ?")
      .bind(videoId)
      .run();
    const restored = await app.request(`/clips/${videoId}/clip.mp4`, {}, env);
    expect(restored.status).toBe(200);
    expect(await restored.text()).toBe("0123456789");
  });

  it("rejects anonymous, invalid, expired, and mismatched tokens for private clips", async () => {
    const owner = await createOwner();
    const otherOwner = await createOwner();
    const videoId = `media-private-token-${crypto.randomUUID()}`;
    await putClip(videoId, "0123456789", {
      ownerUserId: owner.id,
      visibility: "private",
    });
    const secret = env.BETTER_AUTH_SECRET;
    const validToken = await signPrivateClipToken(secret, {
      ownerUserId: owner.id,
      videoId,
    });
    const expiredToken = await signPrivateClipToken(secret, {
      ownerUserId: owner.id,
      ttlSeconds: -1,
      videoId,
    });
    const wrongOwnerToken = await signPrivateClipToken(secret, {
      ownerUserId: otherOwner.id,
      videoId,
    });
    const wrongVideoToken = await signPrivateClipToken(secret, {
      ownerUserId: owner.id,
      videoId: `${videoId}-other`,
    });
    const tamperedToken = `${validToken.slice(0, -1)}${validToken.endsWith("A") ? "B" : "A"}`;

    await Promise.all([
      expectClipTokenStatus(videoId, "not-a-token"),
      expectClipTokenStatus(videoId, "1.two.three"),
      expectClipTokenStatus(videoId, expiredToken),
      expectClipTokenStatus(videoId, wrongOwnerToken),
      expectClipTokenStatus(videoId, wrongVideoToken),
      expectClipTokenStatus(videoId, tamperedToken),
    ]);

    const anonymous = await app.request(`/clips/${videoId}/clip.mp4`, {}, env);
    expect(anonymous.status).toBe(404);
    expect(anonymous.headers.get("Cache-Control")).toBe("no-store");

    const authorized = await app.request(
      `/clips/${videoId}/clip.mp4?token=${encodeURIComponent(validToken)}`,
      {},
      env
    );
    expect(authorized.status).toBe(200);
    expect(authorized.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await authorized.text()).toBe("0123456789");
  });

  it("serves private clips with signed owner playback URLs and private caching", async () => {
    const owner = await createOwner();
    await markEmailVerified(owner.id);
    const videoId = `media-private-owner-${crypto.randomUUID()}`;
    const { etag } = await putClip(videoId, "0123456789", {
      ownerUserId: owner.id,
    });
    await Promise.all([
      env.MEDIA_BUCKET.put(`clips/${videoId}/thumbnail.webp`, "webp", {
        httpMetadata: { contentType: "image/webp" },
      }),
      env.MEDIA_BUCKET.put(`clips/${videoId}/animated.webp`, "anim", {
        httpMetadata: { contentType: "image/webp" },
      }),
    ]);
    const unpublishResponse = await app.request(
      `/api/v1/videos/${videoId}`,
      {
        body: JSON.stringify({ visibility: "private" }),
        headers: {
          "Content-Type": "application/json",
          Cookie: owner.cookie,
        },
        method: "PATCH",
      },
      env
    );
    expect(unpublishResponse.status).toBe(200);

    const playbackResponse = await app.request(
      `/api/v1/videos/${videoId}/playback`,
      { headers: { Cookie: owner.cookie } },
      env
    );
    expect(playbackResponse.status).toBe(200);
    const playback = (await playbackResponse.json()) as {
      playbackUrl: string;
      source: string;
    };
    expect(playback.source).toBe("r2");
    const playbackUrl = new URL(playback.playbackUrl);
    expect(playbackUrl.origin).toBe("http://localhost:3000");
    expect(playbackUrl.pathname).toBe(`/clips/${videoId}/clip.mp4`);
    expect(playbackUrl.searchParams.get("token")).toBeTruthy();
    const mediaPath = `${playbackUrl.pathname}${playbackUrl.search}`;

    const full = await app.request(mediaPath, {}, env);
    expect(full.status).toBe(200);
    expectPrivateClipCache(full, "full");
    expect(await full.text()).toBe("0123456789");

    const ranged = await app.request(
      mediaPath,
      { headers: { Range: "bytes=0-1" } },
      env
    );
    expect(ranged.status).toBe(206);
    expectPrivateClipCache(ranged, "range");
    expect(ranged.headers.get("Content-Range")).toBe("bytes 0-1/10");
    expect(await ranged.text()).toBe("01");

    const head = await app.request(mediaPath, { method: "HEAD" }, env);
    expect(head.status).toBe(200);
    expectPrivateClipCache(head, "head");
    expect(head.headers.get("Content-Length")).toBe("10");

    const notModified = await app.request(
      mediaPath,
      { headers: { "If-None-Match": etag } },
      env
    );
    expect(notModified.status).toBe(304);
    expectPrivateClipCache(notModified, "304");

    const invalidRange = await app.request(
      mediaPath,
      { headers: { Range: "bytes=99-" } },
      env
    );
    expect(invalidRange.status).toBe(416);
    expectPrivateClipCache(invalidRange, "416");
    expect(invalidRange.headers.get("Content-Range")).toBe("bytes */10");

    const anonymous = await app.request(`/clips/${videoId}/clip.mp4`, {}, env);
    expect(anonymous.status).toBe(404);

    const studioResponse = await app.request(
      `/api/v1/videos/${videoId}/studio`,
      { headers: { Cookie: owner.cookie } },
      env
    );
    expect(studioResponse.status).toBe(200);
    const studio = (await studioResponse.json()) as {
      video: { playbackUrl: string; previewUrl: string };
    };
    const studioPlayback = new URL(studio.video.playbackUrl);
    expect(studioPlayback.pathname).toBe(`/clips/${videoId}/clip.mp4`);
    expect(studioPlayback.searchParams.get("token")).toBeTruthy();
    const studioPreview = new URL(studio.video.previewUrl);
    expect(studioPreview.pathname).toBe(`/clips/${videoId}/animated.webp`);
    expect(studioPreview.searchParams.get("token")).toBeTruthy();
    const preview = await app.request(
      `${studioPreview.pathname}${studioPreview.search}`,
      {},
      env
    );
    expect(preview.status).toBe(200);
    expectPrivateClipCache(preview, "preview");
    expect(await preview.text()).toBe("anim");

    const meResponse = await app.request(
      "/api/v1/videos/me",
      { headers: { Cookie: owner.cookie } },
      env
    );
    expect(meResponse.status).toBe(200);
    const me = (await meResponse.json()) as {
      videos: { id: string; playbackUrl?: string; previewUrl?: string }[];
    };
    const meClip = me.videos.find((video) => video.id === videoId);
    expect(meClip?.playbackUrl).toContain(`/clips/${videoId}/clip.mp4?token=`);
    expect(meClip?.previewUrl).toContain(
      `/clips/${videoId}/animated.webp?token=`
    );
  });

  it("does not serve objects without a matching public clip row", async () => {
    const orphanId = `media-orphan-${crypto.randomUUID()}`;
    await env.MEDIA_BUCKET.put(`clips/${orphanId}/clip.mp4`, "0123456789", {
      httpMetadata: { contentType: "video/mp4" },
    });
    const orphan = await app.request(`/clips/${orphanId}/clip.mp4`, {}, env);
    expect(orphan.status).toBe(404);

    const mismatchedId = `media-mismatch-${crypto.randomUUID()}`;
    await seedClipRow(mismatchedId, {
      r2Key: `clips/${mismatchedId}/other.mp4`,
    });
    await env.MEDIA_BUCKET.put(`clips/${mismatchedId}/clip.mp4`, "x", {
      httpMetadata: { contentType: "video/mp4" },
    });
    const mismatched = await app.request(
      `/clips/${mismatchedId}/clip.mp4`,
      {},
      env
    );
    expect(mismatched.status).toBe(404);
  });

  it("returns 416 with Content-Range for invalid or multi-range requests", async () => {
    const videoId = `media-invalid-${crypto.randomUUID()}`;
    await putClip(videoId);

    await Promise.all(
      [
        "bytes=5-2",
        "bytes=10-",
        "bytes=0-1,3-4",
        "bytes=-0",
        "items=0-1",
        "bytes=abc-def",
      ].map(async (range) => {
        const response = await app.request(
          `/clips/${videoId}/clip.mp4`,
          { headers: { Range: range } },
          env
        );
        expect(response.status, range).toBe(416);
        expect(response.headers.get("Content-Range"), range).toBe("bytes */10");
        expect(response.headers.get("Content-Length"), range).toBe("0");
      })
    );
  });

  it("returns 304 for a matching If-None-Match", async () => {
    const videoId = `media-etag-${crypto.randomUUID()}`;
    const { etag } = await putClip(videoId);

    const response = await app.request(
      `/clips/${videoId}/clip.mp4`,
      { headers: { "If-None-Match": etag } },
      env
    );
    expect(response.status).toBe(304);
    expect(response.headers.get("ETag")).toBe(etag);
    expect(response.headers.get("Cache-Control")).toBe(
      "public, max-age=0, must-revalidate"
    );

    const wildcard = await app.request(
      `/clips/${videoId}/clip.mp4`,
      { headers: { "If-None-Match": "*" }, method: "HEAD" },
      env
    );
    expect(wildcard.status).toBe(304);
  });

  it("serves thumbnails and animated previews as WebP", async () => {
    const videoId = `media-webp-${crypto.randomUUID()}`;
    await seedClipRow(videoId);
    await Promise.all(
      ["thumbnail.webp", "animated.webp"].map(async (filename) => {
        await env.MEDIA_BUCKET.put(`clips/${videoId}/${filename}`, "webp", {
          httpMetadata: { contentType: "image/webp" },
        });
        const response = await app.request(
          `/clips/${videoId}/${filename}`,
          {},
          env
        );
        expect(response.status).toBe(200);
        expect(response.headers.get("Content-Type")).toBe("image/webp");
        expect(await response.text()).toBe("webp");
      })
    );
  });

  it("answers OPTIONS preflight with public CORS headers", async () => {
    const response = await app.request(
      `/clips/${crypto.randomUUID()}/clip.mp4`,
      {
        headers: {
          "Access-Control-Request-Headers": "Range",
          "Access-Control-Request-Method": "GET",
          Origin: "https://app.example.com",
        },
        method: "OPTIONS",
      },
      env
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.get("Access-Control-Allow-Methods")).toBe(
      "GET, HEAD, OPTIONS"
    );
    expect(response.headers.get("Cross-Origin-Resource-Policy")).toBe(
      "cross-origin"
    );
  });

  it("returns 404 for unknown files, invalid ids, and missing objects", async () => {
    const videoId = `media-missing-${crypto.randomUUID()}`;
    await seedClipRow(videoId);
    const cases = [
      `/clips/${videoId}/poster.jpg`,
      `/clips/bad.id/clip.mp4`,
      `/clips/${videoId}/clip.mp4`,
      `/clips/${"a".repeat(129)}/clip.mp4`,
    ];
    await Promise.all(
      cases.map(async (path) => {
        const response = await app.request(path, {}, env);
        expect(response.status, path).toBe(404);
      })
    );
  });
});
