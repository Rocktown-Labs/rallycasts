import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import app from "../index";
import { replaceMuxAssetPlaybackPolicy } from "../lib/mux-client";

const bytesToHex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");

const signMuxPayload = async (payload: string, timestamp: number) => {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode("mux-webhook-secret"),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"]
  );
  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${timestamp}.${payload}`)
  );
  return `t=${timestamp},v1=${bytesToHex(digest)}`;
};

const mockExportQueue = () => {
  const send = vi.fn().mockResolvedValue();
  return { queue: { send } as unknown as Queue, send };
};

const postSignedMuxEvent = async (
  eventType: string,
  data: Record<string, unknown>,
  envOverrides: Record<string, unknown> = {}
) => {
  const timestamp = Math.floor(Date.now() / 1000);
  const payload = JSON.stringify({
    data,
    id: `mux-event-${crypto.randomUUID()}`,
    type: eventType,
  });
  const signature = await signMuxPayload(payload, timestamp);
  return app.request(
    "/api/v1/mux/webhook",
    {
      body: payload,
      headers: {
        "Content-Type": "application/json",
        "Mux-Signature": signature,
      },
      method: "POST",
    },
    {
      ...env,
      MUX_WEBHOOK_SECRET: "mux-webhook-secret",
      ...envOverrides,
    }
  );
};

const createOwner = async (prefix: string) => {
  const username = `${prefix}${crypto.randomUUID().slice(0, 8)}`;
  const response = await app.request(
    "/api/auth/sign-up/email",
    {
      body: JSON.stringify({
        email: `${username}@example.com`,
        name: "Mux Test Owner",
        password: "password-12345678",
        username,
      }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    },
    env
  );
  const body = (await response.json()) as { user: { id: string } };
  return body.user.id;
};

describe("Mux webhooks", () => {
  afterEach(() => vi.restoreAllMocks());

  it("creates and revokes playback IDs when a policy changes", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ data: { playback_ids: [] } }))
      .mockResolvedValueOnce(
        Response.json({ data: { id: "signed-playback", policy: "signed" } })
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    await expect(
      replaceMuxAssetPlaybackPolicy(
        "mux-asset-policy",
        "signed",
        "mux-token",
        "mux-secret",
        "public-playback"
      )
    ).resolves.toBe("signed-playback");
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://api.mux.com/video/v1/assets/mux-asset-policy/playback-ids",
      expect.objectContaining({
        body: JSON.stringify({ policy: "signed" }),
        method: "POST",
      })
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      "https://api.mux.com/video/v1/assets/mux-asset-policy/playback-ids/public-playback",
      expect.objectContaining({ method: "DELETE" })
    );
  });

  it("rejects unsigned events", async () => {
    const response = await app.request(
      "/api/v1/mux/webhook",
      {
        body: JSON.stringify({
          id: "mux-event-unsigned",
          type: "video.asset.ready",
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      },
      { ...env, MUX_WEBHOOK_SECRET: "mux-webhook-secret" }
    );

    expect(response.status).toBe(401);
  });

  it("corrects the media type when the footage orientation disagrees", async () => {
    const owner = `orientation${crypto.randomUUID().slice(0, 8)}`;
    const signUpResponse = await app.request(
      "/api/auth/sign-up/email",
      {
        body: JSON.stringify({
          email: `${owner}@example.com`,
          name: "Orientation Owner",
          password: "password-12345678",
          username: owner,
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      },
      env
    );
    const signUpBody = (await signUpResponse.json()) as {
      user: { id: string };
    };
    const videoId = `orientation-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, title, owner_user_id, status, visibility, media_type, mux_upload_id, mux_playback_policy) values (?, ?, ?, 'processing', 'public', 'short', ?, 'public')"
    )
      .bind(videoId, "Landscape clip", signUpBody.user.id, `upload-${videoId}`)
      .run();

    const timestamp = Math.floor(Date.now() / 1000);
    const payload = JSON.stringify({
      data: {
        duration: 42,
        id: `asset-${videoId}`,
        playback_ids: [{ id: `playback-${videoId}`, policy: "public" }],
        status: "ready",
        tracks: [{ max_height: 1080, max_width: 1920, type: "video" }],
        upload_id: `upload-${videoId}`,
      },
      id: `mux-event-${crypto.randomUUID()}`,
      type: "video.asset.ready",
    });
    const signature = await signMuxPayload(payload, timestamp);
    const response = await app.request(
      "/api/v1/mux/webhook",
      {
        body: payload,
        headers: {
          "Content-Type": "application/json",
          "Mux-Signature": `t=${timestamp},v1=${signature}`,
        },
        method: "POST",
      },
      { ...env, MUX_WEBHOOK_SECRET: "mux-webhook-secret" }
    );
    expect(response.status).toBe(202);

    const stored = await env.DB.prepare(
      "select media_type, status from video where id = ?"
    )
      .bind(videoId)
      .first<{ media_type: string; status: string }>();
    // A landscape upload declared as a short becomes a regular video: the
    // asset wins and the shelves stay honest.
    expect(stored).toMatchObject({ media_type: "video", status: "ready" });
  });

  it("keeps vertical footage as a short", async () => {
    const owner = `vertical${crypto.randomUUID().slice(0, 8)}`;
    const signUpResponse = await app.request(
      "/api/auth/sign-up/email",
      {
        body: JSON.stringify({
          email: `${owner}@example.com`,
          name: "Vertical Owner",
          password: "password-12345678",
          username: owner,
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      },
      env
    );
    const signUpBody = (await signUpResponse.json()) as {
      user: { id: string };
    };
    const videoId = `vertical-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, title, owner_user_id, status, visibility, media_type, mux_upload_id, mux_playback_policy) values (?, ?, ?, 'processing', 'public', 'short', ?, 'public')"
    )
      .bind(videoId, "Vertical clip", signUpBody.user.id, `upload-${videoId}`)
      .run();

    const timestamp = Math.floor(Date.now() / 1000);
    const payload = JSON.stringify({
      data: {
        duration: 30,
        id: `asset-${videoId}`,
        playback_ids: [{ id: `playback-${videoId}`, policy: "public" }],
        status: "ready",
        tracks: [{ max_height: 1920, max_width: 1080, type: "video" }],
        upload_id: `upload-${videoId}`,
      },
      id: `mux-event-${crypto.randomUUID()}`,
      type: "video.asset.ready",
    });
    const signature = await signMuxPayload(payload, timestamp);
    const response = await app.request(
      "/api/v1/mux/webhook",
      {
        body: payload,
        headers: {
          "Content-Type": "application/json",
          "Mux-Signature": `t=${timestamp},v1=${signature}`,
        },
        method: "POST",
      },
      { ...env, MUX_WEBHOOK_SECRET: "mux-webhook-secret" }
    );
    expect(response.status).toBe(202);

    const stored = await env.DB.prepare(
      "select media_type, status from video where id = ?"
    )
      .bind(videoId)
      .first<{ media_type: string; status: string }>();
    expect(stored).toMatchObject({ media_type: "short", status: "ready" });
  });

  it("verifies and idempotently stores signed events", async () => {
    const timestamp = Math.floor(Date.now() / 1000);
    const payload = JSON.stringify({
      data: { id: "mux-asset-test", status: "ready" },
      id: `mux-event-${crypto.randomUUID()}`,
      type: "video.asset.ready",
    });
    const signature = await signMuxPayload(payload, timestamp);
    const request = () =>
      app.request(
        "/api/v1/mux/webhook",
        {
          body: payload,
          headers: {
            "Content-Type": "application/json",
            "Mux-Signature": signature,
          },
          method: "POST",
        },
        { ...env, MUX_WEBHOOK_SECRET: "mux-webhook-secret" }
      );

    const firstResponse = await request();
    const duplicateResponse = await request();
    expect(firstResponse.status).toBe(202);
    expect(duplicateResponse.status).toBe(200);
  });

  it("auto-queues clip suggestions for ready non-clip VODs of 15s or longer", async () => {
    const ownerId = await createOwner("autoqueue");
    const videoId = `clip-suggest-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, media_type, mux_upload_id, mux_playback_policy, clip_suggestions_status) values (?, ?, 'Long match', 'processing', 'public', 'video', ?, 'public', 'pending')"
    )
      .bind(videoId, ownerId, `upload-${videoId}`)
      .run();

    const response = await postSignedMuxEvent("video.asset.ready", {
      duration: 15,
      id: `asset-${videoId}`,
      playback_ids: [],
      status: "ready",
      upload_id: `upload-${videoId}`,
    });
    expect(response.status).toBe(202);

    await vi.waitFor(async () => {
      const stored = await env.DB.prepare(
        "select clip_suggestions_status, status from video where id = ?"
      )
        .bind(videoId)
        .first<{ clip_suggestions_status: null | string; status: string }>();
      expect(stored).toEqual({
        clip_suggestions_status: "ready",
        status: "ready",
      });
    });

    const suggestions = await env.DB.prepare(
      "select count(*) as count from video_suggested_clip where video_id = ?"
    )
      .bind(videoId)
      .first<{ count: number }>();
    expect(suggestions?.count).toBeGreaterThan(0);
  });

  it("clears pending clip suggestions for VODs shorter than 15s", async () => {
    const ownerId = await createOwner("shortqueue");
    const videoId = `clip-short-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, media_type, mux_upload_id, mux_playback_policy, clip_suggestions_status) values (?, ?, 'Short clip', 'processing', 'public', 'short', ?, 'public', 'pending')"
    )
      .bind(videoId, ownerId, `upload-${videoId}`)
      .run();

    const response = await postSignedMuxEvent("video.asset.ready", {
      duration: 10,
      id: `asset-${videoId}`,
      playback_ids: [],
      status: "ready",
      upload_id: `upload-${videoId}`,
    });
    expect(response.status).toBe(202);

    const stored = await env.DB.prepare(
      "select clip_suggestions_status from video where id = ?"
    )
      .bind(videoId)
      .first<{ clip_suggestions_status: null | string }>();
    expect(stored?.clip_suggestions_status).toBeNull();
    const suggestions = await env.DB.prepare(
      "select count(*) as count from video_suggested_clip where video_id = ?"
    )
      .bind(videoId)
      .first<{ count: number }>();
    expect(suggestions?.count).toBe(0);
  });

  it("never auto-queues clip suggestions for cut clips", async () => {
    const ownerId = await createOwner("cutqueue");
    const sourceId = `source-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility) values (?, ?, 'Source match', 'ready', 'private')"
    )
      .bind(sourceId, ownerId)
      .run();
    const clipId = `cut-clip-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, media_type, source_video_id, mux_upload_id, mux_playback_policy, clip_suggestions_status) values (?, ?, 'Cut clip', 'processing', 'private', 'short', ?, ?, 'signed', 'pending')"
    )
      .bind(clipId, ownerId, sourceId, `upload-${clipId}`)
      .run();

    const response = await postSignedMuxEvent("video.asset.ready", {
      duration: 30,
      id: `asset-${clipId}`,
      playback_ids: [],
      status: "ready",
      upload_id: `upload-${clipId}`,
    });
    expect(response.status).toBe(202);

    const stored = await env.DB.prepare(
      "select clip_suggestions_status, status from video where id = ?"
    )
      .bind(clipId)
      .first<{ clip_suggestions_status: null | string; status: string }>();
    expect(stored).toEqual({
      clip_suggestions_status: "pending",
      status: "ready",
    });
    const suggestions = await env.DB.prepare(
      "select count(*) as count from video_suggested_clip where video_id = ?"
    )
      .bind(clipId)
      .first<{ count: number }>();
    expect(suggestions?.count).toBe(0);
  });

  it("queues public clips when their static rendition becomes ready without reverting status", async () => {
    const ownerId = await createOwner("staticready");
    const sourceId = `source-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility) values (?, ?, 'Source match', 'ready', 'private')"
    )
      .bind(sourceId, ownerId)
      .run();
    const videoId = `static-clip-${crypto.randomUUID()}`;
    const assetId = `asset-${videoId}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, media_type, source_video_id, mux_asset_id, mux_playback_id, mux_playback_policy) values (?, ?, 'Public clip', 'ready', 'public', 'short', ?, ?, 'pb-old', 'public')"
    )
      .bind(videoId, ownerId, sourceId, assetId)
      .run();
    const { queue, send } = mockExportQueue();

    const response = await postSignedMuxEvent(
      "video.asset.static_renditions.ready",
      {
        id: assetId,
        playback_ids: [{ id: "pb-public", policy: "public" }],
      },
      { CLIP_EXPORT_QUEUE: queue }
    );
    expect(response.status).toBe(202);
    expect(send).toHaveBeenCalledWith({
      muxAssetId: assetId,
      muxPlaybackId: "pb-public",
      videoId,
    });

    const stored = await env.DB.prepare(
      "select status, r2_key, mux_asset_id from video where id = ?"
    )
      .bind(videoId)
      .first<{ mux_asset_id: string; r2_key: null | string; status: string }>();
    expect(stored).toEqual({
      mux_asset_id: assetId,
      r2_key: null,
      status: "ready",
    });

    // Singular rendition events use asset_id and fall back to the row's
    // stored playback ID.
    const singularId = `singular-clip-${crypto.randomUUID()}`;
    const singularAsset = `asset-${singularId}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, media_type, source_video_id, mux_asset_id, mux_playback_id, mux_playback_policy) values (?, ?, 'Singular clip', 'ready', 'public', 'short', ?, ?, 'pb-stored', 'public')"
    )
      .bind(singularId, ownerId, sourceId, singularAsset)
      .run();
    send.mockClear();
    const singularResponse = await postSignedMuxEvent(
      "video.asset.static_rendition.ready",
      { asset_id: singularAsset },
      { CLIP_EXPORT_QUEUE: queue }
    );
    expect(singularResponse.status).toBe(202);
    expect(send).toHaveBeenCalledWith({
      muxAssetId: singularAsset,
      muxPlaybackId: "pb-stored",
      videoId: singularId,
    });
  });

  it("only queues public clips for static rendition events", async () => {
    const ownerId = await createOwner("staticprivate");
    const sourceId = `source-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility) values (?, ?, 'Source match', 'ready', 'private')"
    )
      .bind(sourceId, ownerId)
      .run();
    const privateId = `private-clip-${crypto.randomUUID()}`;
    const privateAsset = `asset-${privateId}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, media_type, source_video_id, mux_asset_id, mux_playback_id, mux_playback_policy) values (?, ?, 'Private clip', 'ready', 'private', 'short', ?, ?, 'pb-private', 'signed')"
    )
      .bind(privateId, ownerId, sourceId, privateAsset)
      .run();
    const exportedId = `exported-clip-${crypto.randomUUID()}`;
    const exportedAsset = `asset-${exportedId}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, media_type, source_video_id, mux_asset_id, mux_playback_id, mux_playback_policy, r2_key) values (?, ?, 'Exported clip', 'ready', 'public', 'short', ?, ?, 'pb-exported', 'public', ?)"
    )
      .bind(
        exportedId,
        ownerId,
        sourceId,
        exportedAsset,
        `clips/${exportedId}/clip.mp4`
      )
      .run();
    const { queue, send } = mockExportQueue();

    const privateResponse = await postSignedMuxEvent(
      "video.asset.static_renditions.ready",
      { id: privateAsset },
      { CLIP_EXPORT_QUEUE: queue }
    );
    expect(privateResponse.status).toBe(202);
    const exportedResponse = await postSignedMuxEvent(
      "video.asset.static_renditions.ready",
      { id: exportedAsset },
      { CLIP_EXPORT_QUEUE: queue }
    );
    expect(exportedResponse.status).toBe(202);
    expect(send).not.toHaveBeenCalled();

    const privateRow = await env.DB.prepare(
      "select status from video where id = ?"
    )
      .bind(privateId)
      .first<{ status: string }>();
    expect(privateRow?.status).toBe("ready");
  });

  it("marks non-exported videos processing on asset deleted and ignores other static rendition events", async () => {
    const ownerId = await createOwner("staticdeleted");
    const sourceId = `source-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility) values (?, ?, 'Source match', 'ready', 'private')"
    )
      .bind(sourceId, ownerId)
      .run();
    const videoId = `deleted-clip-${crypto.randomUUID()}`;
    const assetId = `asset-${videoId}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, media_type, source_video_id, mux_asset_id, mux_playback_id, mux_playback_policy) values (?, ?, 'Deleted asset clip', 'ready', 'public', 'short', ?, ?, 'pb-deleted', 'public')"
    )
      .bind(videoId, ownerId, sourceId, assetId)
      .run();
    const { queue, send } = mockExportQueue();

    const deletedResponse = await postSignedMuxEvent(
      "video.asset.deleted",
      { id: assetId },
      { CLIP_EXPORT_QUEUE: queue }
    );
    expect(deletedResponse.status).toBe(202);
    const failedResponse = await postSignedMuxEvent(
      "video.asset.static_renditions.failed",
      { id: assetId },
      { CLIP_EXPORT_QUEUE: queue }
    );
    expect(failedResponse.status).toBe(202);
    expect(send).not.toHaveBeenCalled();

    const stored = await env.DB.prepare(
      "select status, mux_asset_id from video where id = ?"
    )
      .bind(videoId)
      .first<{ mux_asset_id: null | string; status: string }>();
    expect(stored).toEqual({ mux_asset_id: assetId, status: "processing" });

    // An exported clip has already cleared mux_asset_id, so Mux's deletion
    // webhook for the removed asset is a no-op and does not revoke delivery.
    const exportedId = `exported-deleted-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, media_type, source_video_id, mux_status, r2_key) values (?, ?, 'Exported clip', 'ready', 'public', 'short', ?, 'r2_exported', ?)"
    )
      .bind(exportedId, ownerId, sourceId, `clips/${exportedId}/clip.mp4`)
      .run();
    const exportedDeleted = await postSignedMuxEvent(
      "video.asset.deleted",
      { id: `asset-${exportedId}`, upload_id: `upload-${exportedId}` },
      { CLIP_EXPORT_QUEUE: queue }
    );
    expect(exportedDeleted.status).toBe(202);
    const exportedRow = await env.DB.prepare(
      "select status, mux_status, r2_key from video where id = ?"
    )
      .bind(exportedId)
      .first<{
        mux_status: string;
        r2_key: string;
        status: string;
      }>();
    expect(exportedRow).toEqual({
      mux_status: "r2_exported",
      r2_key: `clips/${exportedId}/clip.mp4`,
      status: "ready",
    });

    const events = await env.DB.prepare(
      "select status from webhook_event where provider = 'mux' and provider_event_id like 'mux-event-%' order by rowid desc limit 2"
    ).all<{ status: string }>();
    expect(events.results.map((event) => event.status)).toEqual([
      "processed",
      "processed",
    ]);
  });

  it("queues R2 export when a public clip asset ready payload has a ready highest rendition", async () => {
    const ownerId = await createOwner("assetreadyexport");
    const sourceId = `source-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility) values (?, ?, 'Source match', 'ready', 'private')"
    )
      .bind(sourceId, ownerId)
      .run();
    const videoId = `ready-export-${crypto.randomUUID()}`;
    const assetId = `asset-${videoId}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, media_type, source_video_id, mux_upload_id, mux_playback_policy) values (?, ?, 'Ready clip', 'processing', 'public', 'short', ?, ?, 'public')"
    )
      .bind(videoId, ownerId, sourceId, `upload-${videoId}`)
      .run();
    const { queue, send } = mockExportQueue();

    const response = await postSignedMuxEvent(
      "video.asset.ready",
      {
        duration: 30,
        id: assetId,
        playback_ids: [{ id: "pb-ready-export", policy: "public" }],
        static_renditions: {
          files: [
            { name: "highest.mp4", resolution: "highest", status: "ready" },
          ],
          status: "ready",
        },
        status: "ready",
        upload_id: `upload-${videoId}`,
      },
      { CLIP_EXPORT_QUEUE: queue }
    );
    expect(response.status).toBe(202);
    expect(send).toHaveBeenCalledWith({
      muxAssetId: assetId,
      muxPlaybackId: "pb-ready-export",
      videoId,
    });
  });
});
