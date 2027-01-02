import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import app from "../index";

const signUp = async (name: string) => {
  const username = `${name.toLowerCase().replaceAll(" ", "")}${crypto.randomUUID().slice(0, 8)}`;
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

  const cookie = response.headers.get("set-cookie");
  const body = (await response.json()) as { user: { id: string } };

  expect(cookie).toBeTruthy();

  return {
    cookie: cookie ?? "",
    id: body.user.id,
  };
};

const markEmailVerified = async (userId: string) => {
  await env.DB.prepare("update user set email_verified = 1 where id = ?")
    .bind(userId)
    .run();
};

const publishVideo = async (videoId: string, title: string) => {
  await env.DB.batch([
    env.DB.prepare(
      "update video set status = 'ready', published_at = ? where id = ?"
    ).bind(Date.now(), videoId),
    env.DB.prepare(
      "insert into search_document (id, entity_id, entity_type, title, content, embedding_status) values (?, ?, 'video', ?, ?, 'ready')"
    ).bind(crypto.randomUUID(), videoId, title, title),
  ]);
};

const jsonRequest = (
  path: string,
  cookie: string,
  body: Record<string, unknown>,
  method = "POST"
) =>
  app.request(
    path,
    {
      body: JSON.stringify(body),
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
      },
      method,
    },
    env
  );

const mockClipExportQueue = () => {
  const send = vi.fn().mockResolvedValue();
  return { queue: { send } as unknown as Queue, send };
};

describe("videos API", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("issues signed playback only to an authenticated private-video owner", async () => {
    const owner = await signUp("Private Playback Owner");
    await markEmailVerified(owner.id);
    const videoId = `private-playback-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, mux_playback_id) values (?, ?, ?, 'ready', 'private', ?)"
    )
      .bind(videoId, owner.id, "Private rally", "private-playback-id")
      .run();

    const signingKey = (await crypto.subtle.generateKey(
      {
        hash: "SHA-256",
        modulusLength: 2048,
        name: "RSASSA-PKCS1-v1_5",
        publicExponent: new Uint8Array([1, 0, 1]),
      },
      true,
      ["sign", "verify"]
    )) as CryptoKeyPair;
    const privateKey = btoa(
      String.fromCodePoint(
        ...new Uint8Array(
          await crypto.subtle.exportKey("pkcs8", signingKey.privateKey)
        )
      )
    );

    const response = await app.request(
      `/api/v1/videos/${videoId}/playback`,
      { headers: { Cookie: owner.cookie } },
      {
        ...env,
        MUX_SIGNING_KEY_ID: "test-signing-key",
        MUX_SIGNING_KEY_SECRET: privateKey,
      }
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { playbackUrl: string };
    const playbackUrl = new URL(body.playbackUrl);
    const token = playbackUrl.searchParams.get("token");
    expect(playbackUrl.hostname).toBe("stream.mux.com");
    expect(token).toBeTruthy();
    expect(token).not.toContain("private-playback-id");
    const [, encodedPayload] = token?.split(".") ?? [];
    const payload = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(
          atob(
            `${encodedPayload}${"=".repeat((4 - ((encodedPayload?.length ?? 0) % 4)) % 4)}`
              .replaceAll("-", "+")
              .replaceAll("_", "/")
          ),
          (character) => character.codePointAt(0) ?? 0
        )
      )
    ) as { aud: string; kid: string; sub: string };
    expect(payload).toMatchObject({
      aud: "v",
      kid: "test-signing-key",
      sub: "private-playback-id",
    });
  });

  it("does not expose internal media fields in public video responses", async () => {
    const owner = await signUp("Public Media Owner");
    const videoId = `public-media-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, mux_asset_id, mux_playback_id, mux_playback_policy, mux_status, mux_upload_id, r2_key) values (?, ?, ?, 'ready', 'public', ?, ?, 'public', ?, ?, ?)"
    )
      .bind(
        videoId,
        owner.id,
        "Public response privacy",
        "private-asset-id",
        "public-playback-id",
        "ready",
        "private-upload-id",
        "private/r2-key"
      )
      .run();

    const response = await app.request(`/api/v1/videos/${videoId}`, {}, env);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { video: Record<string, unknown> };
    expect(body.video).not.toHaveProperty("muxAssetId");
    expect(body.video).not.toHaveProperty("muxPlaybackPolicy");
    expect(body.video).not.toHaveProperty("muxStatus");
    expect(body.video).not.toHaveProperty("muxUploadId");
    expect(body.video).not.toHaveProperty("r2Key");
    expect(body.video).toHaveProperty("muxPlaybackId", "public-playback-id");
  });

  it("does not expose a signed playback ID through a public serializer", async () => {
    const owner = await signUp("Signed Public Video Owner");
    const videoId = `signed-public-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, mux_playback_id, mux_playback_policy) values (?, ?, ?, 'ready', 'public', ?, 'signed')"
    )
      .bind(videoId, owner.id, "Signed public rally", "signed-playback-id")
      .run();

    const response = await app.request(`/api/v1/videos/${videoId}`, {}, env);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { video: Record<string, unknown> };
    expect(body.video).not.toHaveProperty("muxPlaybackId");
    expect(body.video).not.toHaveProperty("thumbnailUrl");
  });

  it("keeps private and processing videos out of public detail routes", async () => {
    const owner = await signUp("Private Video Owner");
    const privateVideoId = `private-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility) values (?, ?, ?, 'processing', 'private')"
    )
      .bind(privateVideoId, owner.id, "Private processing rally")
      .run();

    const publicResponse = await app.request(
      `/api/v1/videos/${privateVideoId}`,
      {},
      env
    );
    expect(publicResponse.status).toBe(404);

    const searchResponse = await app.request(
      "/api/v1/search?q=Private%20processing&type=videos",
      {},
      env
    );
    expect(searchResponse.status).toBe(200);
    await expect(searchResponse.json()).resolves.toMatchObject({ videos: [] });

    const studioResponse = await app.request(
      `/api/v1/videos/${privateVideoId}/studio`,
      { headers: { Cookie: owner.cookie } },
      env
    );
    expect(studioResponse.status).toBe(200);
  });

  it("updates Mux policy before making an asset public", async () => {
    const owner = await signUp("Mux Policy Owner");
    await markEmailVerified(owner.id);
    const videoId = `mux-policy-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, mux_asset_id, mux_playback_policy) values (?, ?, ?, 'ready', 'private', ?, 'signed')"
    )
      .bind(videoId, owner.id, "Mux policy transition", "asset-to-publish")
      .run();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ data: { playback_ids: [] } }))
      .mockResolvedValueOnce(
        Response.json({
          data: { id: "public-playback-replacement", policy: "public" },
        })
      );

    const response = await jsonRequest(
      `/api/v1/videos/${videoId}`,
      owner.cookie,
      { visibility: "public" },
      "PATCH"
    );

    expect(response.status).toBe(200);
    const updated = await env.DB.prepare(
      "select visibility, mux_playback_policy from video where id = ?"
    )
      .bind(videoId)
      .first<{ mux_playback_policy: string; visibility: string }>();
    expect(updated).toEqual({
      mux_playback_policy: "public",
      visibility: "public",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.mux.com/video/v1/assets/asset-to-publish/playback-ids",
      expect.objectContaining({
        body: JSON.stringify({ policy: "public" }),
        method: "POST",
      })
    );
  });

  it("removes a video search document when its visibility becomes private", async () => {
    const owner = await signUp("Search Visibility Owner");
    const createResponse = await jsonRequest("/api/v1/videos", owner.cookie, {
      status: "ready",
      title: "Public semantic kitchen battle",
      visibility: "public",
    });
    expect(createResponse.status).toBe(201);
    const created = (await createResponse.json()) as { video: { id: string } };
    await publishVideo(created.video.id, "Public semantic kitchen battle");

    const indexedBefore = await env.DB.prepare(
      "select id from search_document where entity_type = 'video' and entity_id = ?"
    )
      .bind(created.video.id)
      .first();
    expect(indexedBefore).toBeTruthy();

    const updateResponse = await jsonRequest(
      `/api/v1/videos/${created.video.id}`,
      owner.cookie,
      { visibility: "private" },
      "PATCH"
    );
    expect(updateResponse.status).toBe(200);

    const indexedAfter = await env.DB.prepare(
      "select id from search_document where entity_type = 'video' and entity_id = ?"
    )
      .bind(created.video.id)
      .first();
    expect(indexedAfter).toBeNull();
  });

  it("returns semantic video matches when keywords do not match", async () => {
    const owner = await signUp("Semantic Search Owner");
    const videoId = `semantic-video-${crypto.randomUUID()}`;
    const documentId = `semantic-document-${crypto.randomUUID()}`;
    await env.DB.batch([
      env.DB.prepare(
        "insert into video (id, owner_user_id, title, status, visibility) values (?, ?, ?, 'ready', 'public')"
      ).bind(videoId, owner.id, "Third shot reset masterclass"),
      env.DB.prepare(
        "insert into search_document (id, entity_id, entity_type, title, content, embedding_status) values (?, ?, 'video', ?, ?, 'ready')"
      ).bind(
        documentId,
        videoId,
        "Third shot reset masterclass",
        "Advanced transition-zone strategy"
      ),
    ]);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ embedding: { values: [0.1, 0.2] } })
    );

    const response = await app.request(
      "/api/v1/search?q=soft%20game%20strategy&type=videos",
      {},
      {
        ...env,
        SEARCH_INDEX: {
          query: () =>
            Promise.resolve({
              matches: [{ id: documentId, score: 0.92 }],
            }),
          upsert: () => Promise.resolve(),
        },
      }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ai: { mode: "semantic" },
      videos: [{ id: videoId }],
    });
  });

  it("builds an authenticated hybrid recommendation feed", async () => {
    const owner = await signUp("Feed Video Owner");
    const viewer = await signUp("Feed Viewer");
    const videoId = `feed-video-${crypto.randomUUID()}`;
    const documentId = `feed-document-${crypto.randomUUID()}`;
    await env.DB.batch([
      env.DB.prepare(
        "insert into video (id, owner_user_id, title, status, visibility) values (?, ?, ?, 'ready', 'public')"
      ).bind(videoId, owner.id, "Advanced doubles transition strategy"),
      env.DB.prepare(
        "insert into search_document (id, entity_id, entity_type, title, content, embedding_status) values (?, ?, 'video', ?, ?, 'ready')"
      ).bind(
        documentId,
        videoId,
        "Advanced doubles transition strategy",
        "Competitive pickleball match analysis"
      ),
      env.DB.prepare(
        "insert into user_profile (user_id, bio, skill_level, onboarding_status) values (?, ?, 'advanced', 'complete') on conflict(user_id) do update set bio = excluded.bio, skill_level = excluded.skill_level"
      ).bind(viewer.id, "Competitive doubles and match analysis"),
    ]);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ embedding: { values: [0.1, 0.2] } })
    );

    const response = await app.request(
      "/api/v1/videos/feed",
      { headers: { Cookie: viewer.cookie } },
      {
        ...env,
        SEARCH_INDEX: {
          query: () =>
            Promise.resolve({
              matches: [{ id: documentId, score: 0.95 }],
            }),
          upsert: () => Promise.resolve(),
        },
      }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      mode: "hybrid",
      videos: [
        {
          id: videoId,
          recommendationReason: "Matches your pickleball interests",
        },
      ],
    });
  });

  it("creates an owner-linked private draft before direct Mux upload", async () => {
    const owner = await signUp("Mux Upload Owner");
    await markEmailVerified(owner.id);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json(
        {
          data: {
            id: "mux-upload-test",
            new_asset_settings: { playback_policy: ["public"] },
            status: "waiting",
            url: "https://storage.googleapis.com/video-upload-test",
          },
        },
        { status: 201 }
      )
    );

    const response = await app.request(
      "/api/v1/upload/mux",
      {
        body: JSON.stringify({ title: "Uploaded kitchen battle" }),
        headers: {
          "Content-Type": "application/json",
          Cookie: owner.cookie,
        },
        method: "POST",
      },
      { ...env, MUX_TOKEN_ID: "mux-token", MUX_TOKEN_SECRET: "mux-secret" }
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      uploadId: "mux-upload-test",
      video: {
        ownerUserId: owner.id,
        status: "uploading",
        visibility: "public",
      },
    });
  });

  it("stores the edit recipe with a direct Mux upload and parses it for the owner", async () => {
    const owner = await signUp("Recipe Upload Owner");
    await markEmailVerified(owner.id);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json(
        {
          data: {
            id: "mux-upload-recipe-test",
            new_asset_settings: { playback_policy: ["public"] },
            status: "waiting",
            url: "https://storage.googleapis.com/video-upload-recipe-test",
          },
        },
        { status: 201 }
      )
    );

    const recipe = {
      rotation: 90,
      segments: [
        { end: 45, start: 30 },
        { end: 180, start: 120 },
      ],
      sourceDurationSeconds: 300,
      version: 1,
    };
    const response = await app.request(
      "/api/v1/upload/mux",
      {
        body: JSON.stringify({
          editRecipe: recipe,
          title: "Edited rally upload",
        }),
        headers: {
          "Content-Type": "application/json",
          Cookie: owner.cookie,
        },
        method: "POST",
      },
      { ...env, MUX_TOKEN_ID: "mux-token", MUX_TOKEN_SECRET: "mux-secret" }
    );

    expect(response.status).toBe(201);
    const created = (await response.json()) as {
      video: { editRecipe: typeof recipe; id: string };
    };
    expect(created.video.editRecipe).toEqual(recipe);

    // The owner's studio view parses the stored recipe back.
    const studioResponse = await app.request(
      `/api/v1/videos/${created.video.id}/studio`,
      { headers: { Cookie: owner.cookie } },
      env
    );
    expect(studioResponse.status).toBe(200);
    const studioBody = (await studioResponse.json()) as {
      video: { editRecipe: typeof recipe };
    };
    expect(studioBody.video.editRecipe).toEqual(recipe);

    // The public serializer never exposes the recipe, even once published.
    await publishVideo(created.video.id, "Edited rally upload");
    const publicResponse = await app.request(
      `/api/v1/videos/${created.video.id}`,
      {},
      env
    );
    expect(publicResponse.status).toBe(200);
    const publicBody = (await publicResponse.json()) as {
      video: Record<string, unknown>;
    };
    expect(publicBody.video).not.toHaveProperty("editRecipe");
  });

  it("degrades corrupt stored recipes to null in the studio view", async () => {
    const owner = await signUp("Corrupt Recipe Owner");
    const videoId = `corrupt-recipe-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, edit_recipe) values (?, ?, ?, 'ready', 'public', ?)"
    )
      .bind(videoId, owner.id, "Corrupt recipe rally", "{not-json")
      .run();

    const response = await app.request(
      `/api/v1/videos/${videoId}/studio`,
      { headers: { Cookie: owner.cookie } },
      env
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      video: { editRecipe: unknown };
    };
    expect(body.video.editRecipe).toBeNull();
  });

  it("paginates public videos with an opaque cursor", async () => {
    const owner = await signUp("Pagination Owner");
    await env.DB.batch(
      Array.from({ length: 13 }, (_, index) =>
        env.DB.prepare(
          "insert into video (id, owner_user_id, title, status, visibility) values (?, ?, ?, 'ready', 'public')"
        ).bind(
          `pagination-video-${index.toString().padStart(2, "0")}`,
          owner.id,
          `Pagination rally ${index}`
        )
      )
    );

    const firstResponse = await app.request("/api/v1/videos?limit=5", {}, env);
    expect(firstResponse.status).toBe(200);
    const firstPage = (await firstResponse.json()) as {
      nextCursor: string | null;
      videos: { id: string }[];
    };

    expect(firstPage.videos).toHaveLength(5);
    expect(firstPage.nextCursor).toBeTruthy();

    const secondResponse = await app.request(
      `/api/v1/videos?limit=5&cursor=${encodeURIComponent(firstPage.nextCursor ?? "")}`,
      {},
      env
    );
    expect(secondResponse.status).toBe(200);
    const secondPage = (await secondResponse.json()) as {
      nextCursor: string | null;
      videos: { id: string }[];
    };

    expect(secondPage.videos).toHaveLength(5);
    expect(
      secondPage.videos.some((video) =>
        firstPage.videos.some((firstVideo) => firstVideo.id === video.id)
      )
    ).toBe(false);

    const detailResponse = await app.request(
      `/api/v1/videos/${firstPage.videos[0]?.id}`,
      {},
      env
    );
    expect(detailResponse.status).toBe(200);
    const detail = (await detailResponse.json()) as {
      relatedVideos: { id: string }[];
      video: { id: string };
    };
    expect(detail.relatedVideos.length).toBeGreaterThan(0);
    expect(detail.relatedVideos).not.toContainEqual(
      expect.objectContaining({ id: detail.video.id })
    );

    const invalidResponse = await app.request(
      "/api/v1/videos?cursor=not-a-cursor",
      {},
      env
    );
    expect(invalidResponse.status).toBe(400);
  });

  it("lets video owners pin one comment to the top", async () => {
    const owner = await signUp("Video Owner");
    const commenter = await signUp("Comment Friend");
    const videoResponse = await jsonRequest("/api/v1/videos", owner.cookie, {
      description: "Arkansas open play test clip",
      mediaType: "video",
      title: "Bentonville kitchen battle",
      visibility: "public",
    });

    expect(videoResponse.status).toBe(201);
    const videoData = (await videoResponse.json()) as {
      video: { id: string };
    };
    const videoId = videoData.video.id;
    await publishVideo(videoId, "Bentonville kitchen battle");
    const commentResponse = await jsonRequest(
      `/api/v1/videos/${videoId}/comments`,
      commenter.cookie,
      { content: "Pin this scouting note." }
    );

    expect(commentResponse.status).toBe(201);
    const commentData = (await commentResponse.json()) as {
      comment: { id: string };
    };

    const unauthorizedPin = await jsonRequest(
      `/api/v1/videos/${videoId}/comments/${commentData.comment.id}/pin`,
      commenter.cookie,
      { pinned: true },
      "PATCH"
    );

    expect(unauthorizedPin.status).toBe(404);

    const pinResponse = await jsonRequest(
      `/api/v1/videos/${videoId}/comments/${commentData.comment.id}/pin`,
      owner.cookie,
      { pinned: true },
      "PATCH"
    );

    expect(pinResponse.status).toBe(200);

    const commentsResponse = await app.request(
      `/api/v1/videos/${videoId}/comments`,
      {},
      env
    );
    const commentsData = (await commentsResponse.json()) as {
      comments: { id: string; isPinned: boolean }[];
    };

    expect(commentsData.comments[0]).toMatchObject({
      id: commentData.comment.id,
      isPinned: true,
    });
  });

  it("deletes a video only when requested by the owner and removes it from discovery", async () => {
    const owner = await signUp("Video Delete Owner");
    const otherUser = await signUp("Video Other User");
    const videoResponse = await jsonRequest("/api/v1/videos", owner.cookie, {
      description: "Video to delete",
      mediaType: "video",
      title: "Temporary match",
      visibility: "public",
    });
    expect(videoResponse.status).toBe(201);
    const { video: createdVideo } = (await videoResponse.json()) as {
      video: { id: string };
    };

    // Non-owner cannot delete
    const unauthorizedDelete = await app.request(
      `/api/v1/videos/${createdVideo.id}`,
      { headers: { Cookie: otherUser.cookie }, method: "DELETE" },
      env
    );
    expect(unauthorizedDelete.status).toBe(404);

    // Owner can delete
    const deleteResponse = await app.request(
      `/api/v1/videos/${createdVideo.id}`,
      { headers: { Cookie: owner.cookie }, method: "DELETE" },
      env
    );
    expect(deleteResponse.status).toBe(200);

    // Subsequent retrieval returns 404
    const studioResponse = await app.request(
      `/api/v1/videos/${createdVideo.id}/studio`,
      { headers: { Cookie: owner.cookie } },
      env
    );
    expect(studioResponse.status).toBe(404);
  });

  it("sets publishedAt when publish flag is passed in video patch", async () => {
    const owner = await signUp("Publish Flag Owner");
    const videoResponse = await jsonRequest("/api/v1/videos", owner.cookie, {
      title: "Draft match",
      visibility: "private",
    });
    const { video: createdVideo } = (await videoResponse.json()) as {
      video: { id: string };
    };

    const patchResponse = await jsonRequest(
      `/api/v1/videos/${createdVideo.id}`,
      owner.cookie,
      {
        publish: true,
        visibility: "public",
      },
      "PATCH"
    );
    expect(patchResponse.status).toBe(200);
    const { video: updatedVideo } = (await patchResponse.json()) as {
      video: { publishedAt: string | null };
    };
    expect(updatedVideo.publishedAt).toBeTruthy();
  });

  it("resolves videos by readable slug and keeps UUID URLs working", async () => {
    const owner = await signUp("Slug Video Owner");
    const videoId = crypto.randomUUID();

    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility) values (?, ?, ?, 'ready', 'public')"
    )
      .bind(videoId, owner.id, "LRAC Championship Final")
      .run();

    // Compound slug: <title-slug>-<uuid>
    const slugResponse = await app.request(
      `/api/v1/videos/lrac-championship-final-${videoId}`,
      {},
      env
    );
    const slugBody = (await slugResponse.json()) as {
      video?: { id: string; slug: string; title: string };
    };
    expect(slugResponse.status).toBe(200);
    expect(slugBody.video?.id).toBe(videoId);
    expect(slugBody.video?.title).toBe("LRAC Championship Final");
    expect(slugBody.video?.slug).toBe(`lrac-championship-final-${videoId}`);

    // Bare title slug resolves through the recent-videos fallback.
    const titleSlugResponse = await app.request(
      "/api/v1/videos/lrac-championship-final",
      {},
      env
    );
    const titleSlugBody = (await titleSlugResponse.json()) as {
      video?: { id: string };
    };
    expect(titleSlugResponse.status).toBe(200);
    expect(titleSlugBody.video?.id).toBe(videoId);

    // Raw UUIDs keep working forever: existing shares must never break.
    const uuidResponse = await app.request(
      `/api/v1/videos/${videoId}`,
      {},
      env
    );
    const uuidBody = (await uuidResponse.json()) as {
      video?: { slug: string };
    };
    expect(uuidResponse.status).toBe(200);
    expect(uuidBody.video?.slug).toBe(`lrac-championship-final-${videoId}`);

    // Unknown slugs 404.
    const missingResponse = await app.request(
      "/api/v1/videos/no-such-video-anywhere",
      {},
      env
    );
    expect(missingResponse.status).toBe(404);
  });

  it("sets custom thumbnails only from RallyCasts storage", async () => {
    const owner = await signUp("Custom Thumbnail Owner");
    const created = await jsonRequest("/api/v1/videos", owner.cookie, {
      title: "Thumbnail target",
      visibility: "public",
    });
    const { video: createdVideo } = (await created.json()) as {
      video: { id: string };
    };

    // Arbitrary external URLs are rejected.
    const rejected = await jsonRequest(
      `/api/v1/videos/${createdVideo.id}`,
      owner.cookie,
      { thumbnailUrl: "https://evil.example.com/images/pixel.png" },
      "PATCH"
    );
    expect(rejected.status).toBe(400);

    // Uploads from our own media storage stick and are served as the poster.
    const accepted = await jsonRequest(
      `/api/v1/videos/${createdVideo.id}`,
      owner.cookie,
      { thumbnailUrl: "https://media.example.com/images/abc123.png" },
      "PATCH"
    );
    expect(accepted.status).toBe(200);
    const acceptedBody = (await accepted.json()) as {
      video?: { thumbnailUrl?: string };
    };
    expect(acceptedBody.video?.thumbnailUrl).toBe(
      "https://media.example.com/images/abc123.png"
    );

    // Picking a poster frame replaces the custom thumbnail.
    const framePick = await jsonRequest(
      `/api/v1/videos/${createdVideo.id}`,
      owner.cookie,
      { thumbnailTimeSeconds: 4 },
      "PATCH"
    );
    expect(framePick.status).toBe(200);
    const frameBody = (await framePick.json()) as {
      video?: { thumbnailUrl?: string | null };
    };
    expect(frameBody.video?.thumbnailUrl ?? null).toBeNull();
  });

  it("exposes R2 clip URLs on public videos while hiding internal fields", async () => {
    const owner = await signUp("R2 Public Clip Owner");
    const videoId = `r2-public-${crypto.randomUUID()}`;
    const thumbnailUrl = `http://localhost:3000/clips/${videoId}/thumbnail.webp`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, media_type, mux_asset_id, mux_playback_id, mux_playback_policy, mux_status, mux_upload_id, r2_key, thumbnail_url) values (?, ?, 'R2 clip', 'ready', 'public', 'short', 'internal-asset', null, null, 'r2_exported', 'internal-upload', ?, ?)"
    )
      .bind(videoId, owner.id, `clips/${videoId}/clip.mp4`, thumbnailUrl)
      .run();

    const response = await app.request(`/api/v1/videos/${videoId}`, {}, env);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { video: Record<string, unknown> };
    expect(body.video).toMatchObject({
      playbackUrl: `http://localhost:3000/clips/${videoId}/clip.mp4`,
      previewUrl: `http://localhost:3000/clips/${videoId}/animated.webp`,
      thumbnailUrl,
    });
    for (const hidden of [
      "editRecipe",
      "muxAssetId",
      "muxPlaybackId",
      "muxPlaybackPolicy",
      "muxStatus",
      "muxUploadId",
      "r2Key",
    ]) {
      expect(body.video).not.toHaveProperty(hidden);
    }
  });

  it("enriches owner /me and studio responses with R2 clip URLs", async () => {
    const owner = await signUp("R2 Owner Enrichment");
    const clipId = `r2-owner-clip-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, media_type, mux_status, r2_key) values (?, ?, 'Owner R2 clip', 'ready', 'public', 'short', 'r2_exported', ?)"
    )
      .bind(clipId, owner.id, `clips/${clipId}/clip.mp4`)
      .run();
    const rawId = `non-clip-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, media_type, mux_asset_id, mux_playback_id, mux_playback_policy) values (?, ?, 'Raw match', 'ready', 'public', 'video', 'asset-raw', 'pb-raw', 'public')"
    )
      .bind(rawId, owner.id)
      .run();

    const meResponse = await app.request(
      "/api/v1/videos/me",
      { headers: { Cookie: owner.cookie } },
      env
    );
    expect(meResponse.status).toBe(200);
    const me = (await meResponse.json()) as {
      videos: Record<string, unknown>[];
    };
    const meClip = me.videos.find((video) => video.id === clipId);
    expect(meClip).toMatchObject({
      playbackUrl: `http://localhost:3000/clips/${clipId}/clip.mp4`,
      previewUrl: `http://localhost:3000/clips/${clipId}/animated.webp`,
      r2Key: `clips/${clipId}/clip.mp4`,
    });
    const meRaw = me.videos.find((video) => video.id === rawId);
    expect(meRaw).not.toHaveProperty("playbackUrl");
    expect(meRaw).not.toHaveProperty("previewUrl");

    const studioResponse = await app.request(
      `/api/v1/videos/${clipId}/studio`,
      { headers: { Cookie: owner.cookie } },
      env
    );
    expect(studioResponse.status).toBe(200);
    const studio = (await studioResponse.json()) as {
      video: Record<string, unknown>;
    };
    expect(studio.video).toMatchObject({
      playbackUrl: `http://localhost:3000/clips/${clipId}/clip.mp4`,
      previewUrl: `http://localhost:3000/clips/${clipId}/animated.webp`,
    });
  });

  it("returns the R2 playback URL for an exported clip even without a Mux playback ID", async () => {
    const owner = await signUp("R2 Playback Owner");
    await markEmailVerified(owner.id);
    const videoId = `r2-playback-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, media_type, mux_asset_id, mux_playback_id, mux_playback_policy, mux_status, r2_key) values (?, ?, 'R2 playback clip', 'ready', 'public', 'short', null, null, null, 'r2_exported', ?)"
    )
      .bind(videoId, owner.id, `clips/${videoId}/clip.mp4`)
      .run();

    const response = await app.request(
      `/api/v1/videos/${videoId}/playback`,
      { headers: { Cookie: owner.cookie } },
      env
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      playbackUrl: `http://localhost:3000/clips/${videoId}/clip.mp4`,
      source: "r2",
    });
  });

  it("deletes only the three R2 clip objects when deleting an exported clip", async () => {
    const owner = await signUp("R2 Delete Owner");
    const videoId = `r2-delete-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, media_type, mux_status, r2_key) values (?, ?, 'R2 delete clip', 'ready', 'public', 'short', 'r2_exported', ?)"
    )
      .bind(videoId, owner.id, `clips/${videoId}/clip.mp4`)
      .run();
    const deletedKeys = [
      `clips/${videoId}/clip.mp4`,
      `clips/${videoId}/thumbnail.webp`,
      `clips/${videoId}/animated.webp`,
    ];
    const keptKeys = [`clips/${videoId}/other.bin`, "images/keep.txt"];
    await Promise.all(
      [...deletedKeys, ...keptKeys].map((key) =>
        env.MEDIA_BUCKET.put(key, "data")
      )
    );

    const response = await app.request(
      `/api/v1/videos/${videoId}`,
      { headers: { Cookie: owner.cookie }, method: "DELETE" },
      env
    );
    expect(response.status).toBe(200);

    await Promise.all(
      deletedKeys.map(async (key) => {
        expect(await env.MEDIA_BUCKET.head(key), key).toBeNull();
      })
    );
    await Promise.all(
      keptKeys.map(async (key) => {
        expect(await env.MEDIA_BUCKET.head(key), key).not.toBeNull();
      })
    );
    const stored = await env.DB.prepare("select status from video where id = ?")
      .bind(videoId)
      .first<{ status: string }>();
    expect(stored?.status).toBe("deleted");
  });

  it("requests a static rendition and queues export when a private clip is patched public", async () => {
    const owner = await signUp("Clip Publish Render Owner");
    await markEmailVerified(owner.id);
    const sourceId = `source-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility) values (?, ?, 'Source match', 'ready', 'private')"
    )
      .bind(sourceId, owner.id)
      .run();
    const clipId = `clip-render-${crypto.randomUUID()}`;
    const assetId = `asset-${clipId}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, media_type, source_video_id, mux_asset_id, mux_playback_id, mux_playback_policy, mux_status) values (?, ?, 'Private clip', 'ready', 'private', 'short', ?, ?, 'old-signed', 'signed', 'ready')"
    )
      .bind(clipId, owner.id, sourceId, assetId)
      .run();
    const { queue, send } = mockClipExportQueue();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json({ data: { id: assetId, playback_ids: [] } })
      )
      .mockResolvedValueOnce(
        Response.json({ data: { id: "new-public", policy: "public" } })
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        Response.json({ data: { status: "ready" } }, { status: 201 })
      );

    const response = await app.request(
      `/api/v1/videos/${clipId}`,
      {
        body: JSON.stringify({ visibility: "public" }),
        headers: {
          "Content-Type": "application/json",
          Cookie: owner.cookie,
        },
        method: "PATCH",
      },
      { ...env, CLIP_EXPORT_QUEUE: queue }
    );
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      `https://api.mux.com/video/v1/assets/${assetId}/static-renditions`,
      expect.objectContaining({
        body: JSON.stringify({ resolution: "highest" }),
        method: "POST",
      })
    );
    expect(send).toHaveBeenCalledWith({
      muxAssetId: assetId,
      muxPlaybackId: "new-public",
      videoId: clipId,
    });
    const stored = await env.DB.prepare(
      "select visibility, mux_playback_policy, mux_playback_id from video where id = ?"
    )
      .bind(clipId)
      .first<{
        mux_playback_id: string;
        mux_playback_policy: string;
        visibility: string;
      }>();
    expect(stored).toEqual({
      mux_playback_id: "new-public",
      mux_playback_policy: "public",
      visibility: "public",
    });
  });
});
