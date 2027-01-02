import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createMuxClip,
  createMuxUploadUrl,
  ensureMuxStaticRendition,
} from "./mux-client";

const uploadResponse = () =>
  Response.json(
    {
      data: {
        id: "upload-1",
        new_asset_settings: { playback_policy: ["public"] },
        status: "waiting",
        url: "https://storage.googleapis.com/upload-1",
      },
    },
    { status: 201 }
  );

const clipResponse = () =>
  Response.json(
    {
      data: {
        id: "clip-asset",
        playback_ids: [{ id: "clip-playback", policy: "public" }],
        status: "preparing",
      },
    },
    { status: 201 }
  );

describe("Mux client payloads", () => {
  afterEach(() => vi.restoreAllMocks());

  it("requests basic video quality for direct uploads", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(uploadResponse());

    await expect(
      createMuxUploadUrl("token-id", "token-secret", "video-1", "*", "public")
    ).resolves.toEqual({
      uploadId: "upload-1",
      uploadUrl: "https://storage.googleapis.com/upload-1",
    });

    const body = JSON.parse(
      String((fetchMock.mock.calls[0]?.[1] as RequestInit | undefined)?.body)
    ) as {
      new_asset_settings: Record<string, unknown>;
    };
    expect(body.new_asset_settings).toMatchObject({
      playback_policy: ["public"],
      video_quality: "basic",
    });
  });

  it("adds a highest static rendition only for public clips", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(clipResponse())
      .mockResolvedValueOnce(clipResponse());

    await createMuxClip(
      "source-asset",
      1,
      15,
      "token-id",
      "token-secret",
      "clip-video",
      "public"
    );
    await createMuxClip(
      "source-asset",
      1,
      15,
      "token-id",
      "token-secret",
      "clip-video-private",
      "signed"
    );

    const publicBody = JSON.parse(
      String((fetchMock.mock.calls[0]?.[1] as RequestInit | undefined)?.body)
    ) as Record<string, unknown>;
    expect(publicBody).toMatchObject({
      playback_policies: ["public"],
      static_renditions: [{ resolution: "highest" }],
      video_quality: "basic",
    });

    const signedBody = JSON.parse(
      String((fetchMock.mock.calls[1]?.[1] as RequestInit | undefined)?.body)
    ) as Record<string, unknown>;
    expect(signedBody).toMatchObject({
      playback_policies: ["signed"],
      video_quality: "basic",
    });
    expect(signedBody).not.toHaveProperty("static_renditions");
  });

  it("allows explicitly disabling or enabling static renditions", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(clipResponse())
      .mockResolvedValueOnce(clipResponse());

    await createMuxClip(
      "source-asset",
      0,
      20,
      "token-id",
      "token-secret",
      "public-without-rendition",
      "public",
      false
    );
    await createMuxClip(
      "source-asset",
      0,
      20,
      "token-id",
      "token-secret",
      "private-with-rendition",
      "signed",
      true
    );

    const disabledBody = JSON.parse(
      String((fetchMock.mock.calls[0]?.[1] as RequestInit | undefined)?.body)
    ) as Record<string, unknown>;
    expect(disabledBody).not.toHaveProperty("static_renditions");

    const enabledBody = JSON.parse(
      String((fetchMock.mock.calls[1]?.[1] as RequestInit | undefined)?.body)
    ) as Record<string, unknown>;
    expect(enabledBody).toMatchObject({
      static_renditions: [{ resolution: "highest" }],
    });
  });
});

describe("ensureMuxStaticRendition", () => {
  afterEach(() => vi.restoreAllMocks());

  it("posts the highest rendition and reports preparing or ready", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json({ data: { status: "preparing" } }, { status: 201 })
      )
      .mockResolvedValueOnce(
        Response.json({ data: { status: "ready" } }, { status: 200 })
      );

    await expect(
      ensureMuxStaticRendition("asset-1", "token-id", "token-secret")
    ).resolves.toEqual({ status: "preparing" });
    await expect(
      ensureMuxStaticRendition("asset-1", "token-id", "token-secret")
    ).resolves.toEqual({ status: "ready" });

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "https://api.mux.com/video/v1/assets/asset-1/static-renditions",
      expect.objectContaining({
        body: JSON.stringify({ resolution: "highest" }),
        method: "POST",
      })
    );
  });

  it("checks the existing asset when Mux returns a conflict", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("exists", { status: 409 }))
      .mockResolvedValueOnce(
        Response.json({
          data: {
            id: "asset-1",
            playback_ids: [],
            static_renditions: {
              files: [{ name: "highest.mp4", resolution: "highest" }],
              status: "ready",
            },
            status: "ready",
          },
        })
      )
      .mockResolvedValueOnce(new Response("exists", { status: 400 }))
      .mockResolvedValueOnce(
        Response.json({
          data: {
            id: "asset-1",
            playback_ids: [],
            static_renditions: {
              files: [{ name: "highest.mp4", resolution: "highest" }],
              status: "preparing",
            },
            status: "ready",
          },
        })
      );

    await expect(
      ensureMuxStaticRendition("asset-1", "token-id", "token-secret")
    ).resolves.toEqual({ status: "ready" });
    await expect(
      ensureMuxStaticRendition("asset-1", "token-id", "token-secret")
    ).resolves.toEqual({ status: "preparing" });
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://api.mux.com/video/v1/assets/asset-1",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: expect.stringContaining("Basic "),
        }),
      })
    );
  });

  it("throws when Mux rejects the rendition request", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("boom", { status: 500 })
    );
    await expect(
      ensureMuxStaticRendition("asset-1", "token-id", "token-secret")
    ).rejects.toThrow("Mux static rendition creation failed: 500");
  });
});
