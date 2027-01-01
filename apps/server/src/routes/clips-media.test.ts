import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import app from "../index";

const putClip = async (videoId: string, bytes = "0123456789") => {
  const key = `clips/${videoId}/clip.mp4`;
  await env.MEDIA_BUCKET.put(key, bytes, {
    httpMetadata: {
      cacheControl: "public, max-age=31536000, immutable",
      contentType: "video/mp4",
    },
  });
  const stored = await env.MEDIA_BUCKET.head(key);
  return { etag: stored?.httpEtag ?? "", key };
};

describe("/clips media route", () => {
  it("serves full clips and HEAD with immutable cross-origin headers", async () => {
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
      "public, max-age=31536000, immutable"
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
      "public, max-age=31536000, immutable"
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
