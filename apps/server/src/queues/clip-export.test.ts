import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";

import app from "../index";
import clipExportWorker from "./clip-export";

const message = (body: unknown, attempts = 1) => ({
  ack: vi.fn(),
  attempts,
  body,
  retry: vi.fn(),
});

const batch = (messages: ReturnType<typeof message>[]) =>
  ({
    ackAll: vi.fn(),
    messages,
    queue: "clip-export",
    retryAll: vi.fn(),
  }) as unknown as MessageBatch<never>;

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

describe("clip export queue consumer", () => {
  it("acks successful messages but retries transient and exhausted failures for the DLQ", async () => {
    const ownerUserId = await signUp("Queue Owner");
    const sourceVideoId = `clip-queue-source-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility) values (?, ?, 'Source match', 'ready', 'private')"
    )
      .bind(sourceVideoId, ownerUserId)
      .run();
    const videoId = `clip-queue-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, source_video_id, mux_asset_id, mux_playback_id, mux_playback_policy) values (?, ?, 'Clip', 'ready', 'public', ?, 'asset-queue', 'playback-queue', 'public')"
    )
      .bind(videoId, ownerUserId, sourceVideoId)
      .run();

    // Missing MEDIA_BUCKET makes the eligible export fail transiently.
    const transient = message(
      {
        muxAssetId: "asset-queue",
        muxPlaybackId: "playback-queue",
        videoId,
      },
      2
    );
    // Missing/deleted rows are no-ops, so the consumer acks them.
    const noop = message(
      {
        muxAssetId: "missing",
        muxPlaybackId: "missing",
        videoId: `missing-${crypto.randomUUID()}`,
      },
      1
    );
    const exhausted = message(
      {
        muxAssetId: "asset-queue",
        muxPlaybackId: "playback-queue",
        videoId,
      },
      5
    );

    await clipExportWorker.queue(batch([transient, noop, exhausted]), {
      BETTER_AUTH_URL: "http://localhost:3000",
      DB: env.DB,
      MUX_TOKEN_ID: "token",
      MUX_TOKEN_SECRET: "secret",
    });

    expect(transient.ack).not.toHaveBeenCalled();
    expect(transient.retry).toHaveBeenCalledTimes(1);
    expect(noop.ack).toHaveBeenCalledTimes(1);
    expect(exhausted.ack).not.toHaveBeenCalled();
    expect(exhausted.retry).toHaveBeenCalledTimes(1);
  });

  it("retries claim-blocked deliveries after the active export lease", async () => {
    const ownerUserId = await signUp("Queue Claim Owner");
    const sourceVideoId = `clip-queue-claim-source-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility) values (?, ?, 'Source match', 'ready', 'private')"
    )
      .bind(sourceVideoId, ownerUserId)
      .run();
    const videoId = `clip-queue-claim-${crypto.randomUUID()}`;
    const activeClaim = `r2_exporting:${Date.now() + 600_000}:active`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, source_video_id, mux_asset_id, mux_playback_id, mux_playback_policy, mux_status, updated_at) values (?, ?, 'Clip', 'ready', 'public', ?, ?, ?, 'public', ?, ?)"
    )
      .bind(
        videoId,
        ownerUserId,
        sourceVideoId,
        `asset-${videoId}`,
        `playback-${videoId}`,
        activeClaim,
        Date.now()
      )
      .run();
    const blocked = message(
      {
        muxAssetId: `asset-${videoId}`,
        muxPlaybackId: `playback-${videoId}`,
        videoId,
      },
      1
    );

    await clipExportWorker.queue(batch([blocked]), {
      BETTER_AUTH_URL: "http://localhost:3000",
      DB: env.DB,
      MEDIA_BUCKET: env.MEDIA_BUCKET,
      MUX_TOKEN_ID: "token",
      MUX_TOKEN_SECRET: "secret",
    });

    expect(blocked.ack).not.toHaveBeenCalled();
    expect(blocked.retry).toHaveBeenCalledTimes(1);
    expect(blocked.retry).toHaveBeenCalledWith({
      delaySeconds: expect.any(Number),
    });
    const retryOptions = blocked.retry.mock.calls[0]?.[0] as
      | { delaySeconds?: number }
      | undefined;
    expect(retryOptions?.delaySeconds).toBeGreaterThan(0);
    expect(retryOptions?.delaySeconds).toBeLessThanOrEqual(901);
    const stored = await env.DB.prepare(
      "select mux_status, r2_key from video where id = ?"
    )
      .bind(videoId)
      .first<{ mux_status: string; r2_key: null | string }>();
    expect(stored).toEqual({ mux_status: activeClaim, r2_key: null });
  });
});
