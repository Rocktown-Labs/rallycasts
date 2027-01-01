import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import app from "../index";
import {
  heuristicClipCandidates,
  normalizeClipCandidates,
} from "../lib/suggested-clips";

const signUp = async (name: string) => {
  const username = name.toLowerCase().replaceAll(" ", "");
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
  await env.DB.prepare("update user set email_verified = 1 where id = ?")
    .bind(body.user.id)
    .run();
  return { cookie: cookie ?? "", id: body.user.id };
};

const seedRawVideo = async (ownerUserId: string) => {
  const videoId = `video-${crypto.randomUUID()}`;
  await env.DB.prepare(
    "insert into video (id, owner_user_id, title, status, visibility, mux_asset_id, mux_playback_id, mux_playback_policy, duration_seconds) values (?, ?, 'Saturday match', 'ready', 'private', 'asset_raw', 'pb_raw', 'public', 600)"
  )
    .bind(videoId, ownerUserId)
    .run();
  return videoId;
};

const GEMINI_CLIPS = {
  clips: [
    { endSeconds: 95, label: "Long dink rally", score: 0.9, startSeconds: 40 },
    // Overlaps the first, lower score: dropped.
    { endSeconds: 100, label: "Dupe", score: 0.4, startSeconds: 60 },
    // Too short: widened to 15 s around its middle.
    { endSeconds: 305, label: "Erne winner", score: 0.8, startSeconds: 300 },
    // Past the end: clamped to the video.
    { endSeconds: 700, label: "Match point", score: 0.7, startSeconds: 560 },
  ],
};

const mockAnalysis = () =>
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = String(input);
    if (url.startsWith("https://image.mux.com/pb_raw/storyboard.json")) {
      return Promise.resolve(
        Response.json({
          tiles: [{ start: 0 }, { start: 60 }, { start: 120 }],
          url: "https://image.mux.com/pb_raw/storyboard.jpg",
        })
      );
    }
    if (url.startsWith("https://image.mux.com/pb_raw/storyboard.jpg")) {
      return Promise.resolve(new Response(new Uint8Array([255, 216, 255])));
    }
    if (url.includes("generativelanguage.googleapis.com")) {
      return Promise.resolve(
        Response.json({
          candidates: [
            { content: { parts: [{ text: JSON.stringify(GEMINI_CLIPS) }] } },
          ],
        })
      );
    }
    if (url.endsWith("/video/v1/assets")) {
      return Promise.resolve(
        Response.json({
          data: {
            id: `asset_clip_${crypto.randomUUID()}`,
            playback_ids: [{ id: "pb_clip", policy: "public" }],
            status: "preparing",
          },
        })
      );
    }
    if (url.endsWith("/video/v1/assets/asset_raw")) {
      return Promise.resolve(
        Response.json({
          data: {
            id: "asset_raw",
            playback_ids: [{ id: "pb_raw", policy: "public" }],
          },
        })
      );
    }
    if (url.endsWith("/video/v1/assets/asset_raw/playback-ids")) {
      return Promise.resolve(
        Response.json({ data: { id: "pb_signed", policy: "signed" } })
      );
    }
    return Promise.resolve(Response.json({}));
  });

const post = (path: string, cookie: string, body?: unknown) =>
  app.request(
    path,
    {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { "Content-Type": "application/json", Cookie: cookie },
      method: "POST",
    },
    env
  );

interface SuggestedClip {
  endSeconds: number;
  id: string;
  label: string;
  source: string;
  startSeconds: number;
  status: string;
}

describe("Suggested clip math", () => {
  it("clamps, widens and de-overlaps AI segments", () => {
    expect(normalizeClipCandidates(GEMINI_CLIPS.clips, 600)).toEqual([
      {
        endSeconds: 95,
        label: "Long dink rally",
        score: 0.9,
        startSeconds: 40,
      },
      {
        endSeconds: 310,
        label: "Erne winner",
        score: 0.8,
        startSeconds: 295,
      },
      { endSeconds: 600, label: "Match point", score: 0.7, startSeconds: 560 },
    ]);
  });

  it("spreads fallback windows across the match", () => {
    const clips = heuristicClipCandidates(600);
    expect(clips).toHaveLength(8);
    for (const clip of clips) {
      expect(clip.endSeconds - clip.startSeconds).toBe(45);
      expect(clip.startSeconds).toBeGreaterThanOrEqual(0);
      expect(clip.endSeconds).toBeLessThanOrEqual(600);
    }
    expect(heuristicClipCandidates(10)).toEqual([]);
  });
});

describe("Suggested clips API", () => {
  afterEach(() => vi.restoreAllMocks());

  it("analyzes, lists, dismisses and accepts suggested clips", async () => {
    const owner = await signUp("Pia Player");
    const videoId = await seedRawVideo(owner.id);
    mockAnalysis();

    const analyzed = await post(
      `/api/v1/videos/${videoId}/suggested-clips/analyze`,
      owner.cookie
    );
    expect(analyzed.status).toBe(200);
    const result = (await analyzed.json()) as {
      clips: SuggestedClip[];
      status: string;
    };
    expect(result.status).toBe("ready");
    expect(result.clips.map((clip) => clip.label)).toEqual([
      "Long dink rally",
      "Erne winner",
      "Match point",
    ]);
    expect(result.clips.every((clip) => clip.source === "gemini")).toBe(true);

    const [first, second, third] = result.clips;
    const dismissed = await post(
      `/api/v1/videos/${videoId}/suggested-clips/${third?.id}/dismiss`,
      owner.cookie
    );
    expect(dismissed.status).toBe(200);

    const acceptDismissed = await post(
      `/api/v1/videos/${videoId}/suggested-clips/${third?.id}/accept`,
      owner.cookie,
      {}
    );
    expect(acceptDismissed.status).toBe(409);
    expect(await acceptDismissed.json()).toEqual({
      message: "This suggested clip was dismissed",
    });

    const listed = await app.request(
      `/api/v1/videos/${videoId}/suggested-clips`,
      { headers: { Cookie: owner.cookie } },
      env
    );
    const list = (await listed.json()) as {
      clips: SuggestedClip[];
      status: string;
    };
    expect(list.status).toBe("ready");
    expect(list.clips.map((clip) => clip.id)).toEqual([first?.id, second?.id]);

    const accepted = await post(
      `/api/v1/videos/${videoId}/suggested-clips/${first?.id}/accept`,
      owner.cookie,
      { title: "Best rally" }
    );
    expect(accepted.status).toBe(201);
    const acceptedBody = (await accepted.json()) as {
      suggestion: SuggestedClip & { clipVideoId: string };
      video: { id: string; sourceVideoId: string; visibility: string };
    };
    expect(acceptedBody.suggestion.status).toBe("accepted");
    expect(acceptedBody.video).toMatchObject({
      clipEndSeconds: 95,
      clipStartSeconds: 40,
      sourceVideoId: videoId,
      title: "Best rally",
      visibility: "private",
    });
    expect(acceptedBody.suggestion.clipVideoId).toBe(acceptedBody.video.id);

    // Someone else can't read the owner's suggestions.
    const stranger = await signUp("Sam Stranger");
    const hidden = await app.request(
      `/api/v1/videos/${videoId}/suggested-clips`,
      { headers: { Cookie: stranger.cookie } },
      env
    );
    expect(hidden.status).toBe(404);
  });

  it("falls back to evenly spaced clips without an AI key", async () => {
    const owner = await signUp("Nia Nokey");
    const videoId = await seedRawVideo(owner.id);
    const response = await app.request(
      `/api/v1/videos/${videoId}/suggested-clips/analyze`,
      { headers: { Cookie: owner.cookie }, method: "POST" },
      { ...env, GOOGLE_GENERATIVE_AI_API_KEY: undefined }
    );
    expect(response.status).toBe(200);
    const result = (await response.json()) as { clips: SuggestedClip[] };
    expect(result.clips).toHaveLength(8);
    expect(result.clips.every((clip) => clip.source === "heuristic")).toBe(
      true
    );
  });

  it("posts selected clips plus the full match in one call", async () => {
    const owner = await signUp("Rae Poster");
    const videoId = await seedRawVideo(owner.id);
    const spy = mockAnalysis();
    const analyzed = await post(
      `/api/v1/videos/${videoId}/suggested-clips/analyze`,
      owner.cookie
    );
    const { clips } = (await analyzed.json()) as { clips: SuggestedClip[] };

    const published = await post(
      `/api/v1/videos/${videoId}/publish`,
      owner.cookie,
      {
        clipIds: [clips[0]?.id, clips[1]?.id],
        includeFullMatch: true,
        mode: "selected",
        taggedUserIds: [owner.id],
        title: "Saturday doubles",
        visibility: "public",
      }
    );
    expect(published.status).toBe(200);
    const body = (await published.json()) as {
      clips: { sourceVideoId: string; title: string; visibility: string }[];
      video: { taggedUserIds: string[]; title: string; visibility: string };
    };
    expect(body.clips).toHaveLength(2);
    expect(body.clips.map((clip) => clip.title).toSorted()).toEqual([
      "Saturday doubles · Erne winner",
      "Saturday doubles · Long dink rally",
    ]);
    expect(body.clips.every((clip) => clip.visibility === "public")).toBe(true);
    expect(body.video).toMatchObject({
      taggedUserIds: [owner.id],
      title: "Saturday doubles",
      visibility: "public",
    });
    const clipCreates = spy.mock.calls.filter((call) =>
      String(call[0]).endsWith("/video/v1/assets")
    );
    expect(clipCreates).toHaveLength(2);
  });

  it("posts the full match as is", async () => {
    const owner = await signUp("Tao Asis");
    const videoId = await seedRawVideo(owner.id);
    mockAnalysis();
    const published = await post(
      `/api/v1/videos/${videoId}/publish`,
      owner.cookie,
      {
        mode: "as_is",
        title: "Whole match",
        visibility: "friends",
      }
    );
    expect(published.status).toBe(200);
    const body = (await published.json()) as {
      clips: unknown[];
      video: { title: string; visibility: string };
    };
    expect(body.clips).toEqual([]);
    expect(body.video).toMatchObject({
      title: "Whole match",
      visibility: "friends",
    });
  });

  it("requests a static rendition when republishing an existing clip public", async () => {
    const owner = await signUp("Static Publisher");
    const videoId = await seedRawVideo(owner.id);
    mockAnalysis();
    const analyzed = await post(
      `/api/v1/videos/${videoId}/suggested-clips/analyze`,
      owner.cookie
    );
    const { clips } = (await analyzed.json()) as { clips: SuggestedClip[] };
    const [suggestion] = clips;
    expect(suggestion).toBeTruthy();
    const existingClipId = `existing-clip-${crypto.randomUUID()}`;
    await env.DB.prepare(
      "insert into video (id, owner_user_id, title, status, visibility, media_type, source_video_id, mux_asset_id, mux_playback_id, mux_playback_policy) values (?, ?, 'Existing clip', 'ready', 'private', 'short', ?, 'asset-existing', 'pb-old', 'signed')"
    )
      .bind(existingClipId, owner.id, videoId)
      .run();
    await env.DB.prepare(
      "update video_suggested_clip set clip_video_id = ?, status = 'accepted' where id = ?"
    )
      .bind(existingClipId, suggestion?.id)
      .run();
    vi.restoreAllMocks();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation((input, init) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (
          url.endsWith("/video/v1/assets/asset-existing") &&
          method === "GET"
        ) {
          return Promise.resolve(
            Response.json({
              data: {
                id: "asset-existing",
                playback_ids: [{ id: "pb-old", policy: "signed" }],
                status: "ready",
              },
            })
          );
        }
        if (
          url.endsWith("/video/v1/assets/asset-existing/playback-ids") &&
          method === "POST"
        ) {
          return Promise.resolve(
            Response.json({ data: { id: "pb-new", policy: "public" } })
          );
        }
        if (
          url.endsWith("/video/v1/assets/asset-existing/playback-ids/pb-old") &&
          method === "DELETE"
        ) {
          return Promise.resolve(new Response(null, { status: 204 }));
        }
        if (
          url.endsWith("/video/v1/assets/asset-existing/static-renditions") &&
          method === "POST"
        ) {
          return Promise.resolve(
            Response.json({ data: { status: "ready" } }, { status: 201 })
          );
        }
        return Promise.resolve(
          new Response(`unexpected ${method} ${url}`, { status: 500 })
        );
      });
    const send = vi.fn().mockResolvedValue();
    const response = await app.request(
      `/api/v1/videos/${videoId}/publish`,
      {
        body: JSON.stringify({
          clipIds: [suggestion?.id],
          mode: "selected",
          title: "Static publish",
          visibility: "public",
        }),
        headers: {
          "Content-Type": "application/json",
          Cookie: owner.cookie,
        },
        method: "POST",
      },
      { ...env, CLIP_EXPORT_QUEUE: { send } as unknown as Queue }
    );
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.mux.com/video/v1/assets/asset-existing/static-renditions",
      expect.objectContaining({
        body: JSON.stringify({ resolution: "highest" }),
        method: "POST",
      })
    );
    expect(send).toHaveBeenCalledWith({
      muxAssetId: "asset-existing",
      muxPlaybackId: "pb-new",
      videoId: existingClipId,
    });
  });
});
