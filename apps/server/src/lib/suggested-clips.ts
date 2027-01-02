import { createDb } from "@rallycaststv/db";
import { video, videoSuggestedClip } from "@rallycaststv/db/schema/domain";
import { and, asc, eq } from "drizzle-orm";
import type { Context } from "hono";

import { parseGemmaJsonResponse } from "./court-classifier-ai";
import { runInBackground } from "./event-lifecycle";
import { createId } from "./ids";
import { createMuxPlaybackToken } from "./mux-client";
import type { AppEnv } from "./types";

type Db = ReturnType<typeof createDb>;

export const SUGGESTED_CLIP_MIN_SECONDS = 15;
export const SUGGESTED_CLIP_MAX_SECONDS = 120;
export const SUGGESTED_CLIP_LIMIT = 8;
export const GEMINI_CLIP_MODEL = "gemini-2.5-flash";

const GEMINI_API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
const MUX_IMAGE_BASE_URL = "https://image.mux.com";
const FETCH_TIMEOUT_MS = 30_000;
const HEURISTIC_WINDOW_SECONDS = 45;
const LABEL_MAX_LENGTH = 60;

export interface ClipCandidate {
  endSeconds: number;
  label: string;
  score: number;
  startSeconds: number;
}

export type ClipSuggestionSource = "gemini" | "heuristic";

export interface ClipSuggestionEnv {
  GOOGLE_GENERATIVE_AI_API_KEY?: string;
  MUX_SIGNING_KEY_ID?: string;
  MUX_SIGNING_KEY_SECRET?: string;
}

const round = (value: number) => Math.round(value * 10) / 10;

const overlaps = (a: ClipCandidate, b: ClipCandidate) =>
  a.startSeconds < b.endSeconds && b.startSeconds < a.endSeconds;

const toCandidate = (
  raw: unknown,
  durationSeconds: number
): ClipCandidate | null => {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const start = Number(record.startSeconds);
  const end = Number(record.endSeconds);
  if (!(Number.isFinite(start) && Number.isFinite(end))) {
    return null;
  }
  let startSeconds = Math.max(0, start);
  let endSeconds = Math.min(durationSeconds, end);
  if (endSeconds - startSeconds > SUGGESTED_CLIP_MAX_SECONDS) {
    endSeconds = startSeconds + SUGGESTED_CLIP_MAX_SECONDS;
  }
  if (endSeconds - startSeconds < SUGGESTED_CLIP_MIN_SECONDS) {
    // Widen short moments to the minimum clip length around their middle.
    const middle = (startSeconds + endSeconds) / 2;
    startSeconds = Math.max(0, middle - SUGGESTED_CLIP_MIN_SECONDS / 2);
    endSeconds = Math.min(
      durationSeconds,
      startSeconds + SUGGESTED_CLIP_MIN_SECONDS
    );
    startSeconds = Math.max(0, endSeconds - SUGGESTED_CLIP_MIN_SECONDS);
  }
  if (endSeconds - startSeconds < SUGGESTED_CLIP_MIN_SECONDS) {
    return null;
  }
  const label =
    typeof record.label === "string" && record.label.trim()
      ? record.label.trim().slice(0, LABEL_MAX_LENGTH)
      : "Highlight";
  const score = Number(record.score);
  return {
    endSeconds: round(endSeconds),
    label,
    score: Number.isFinite(score) ? Math.min(1, Math.max(0, score)) : 0.5,
    startSeconds: round(startSeconds),
  };
};

/**
 * Clamps raw segments to the video, keeps each clip between 15 and 120
 * seconds, drops overlaps (the higher score wins), and returns at most
 * SUGGESTED_CLIP_LIMIT clips in playback order.
 */
export const normalizeClipCandidates = (
  raw: unknown[],
  durationSeconds: number
): ClipCandidate[] => {
  const ranked = raw
    .map((item) => toCandidate(item, durationSeconds))
    .filter((item): item is ClipCandidate => item !== null)
    .toSorted((a, b) => b.score - a.score);
  const kept: ClipCandidate[] = [];
  for (const candidate of ranked) {
    if (kept.length >= SUGGESTED_CLIP_LIMIT) {
      break;
    }
    if (!kept.some((existing) => overlaps(existing, candidate))) {
      kept.push(candidate);
    }
  }
  return kept.toSorted((a, b) => a.startSeconds - b.startSeconds);
};

/**
 * Fallback when AI analysis is unavailable: evenly spaced windows across
 * the match so the player still has starting points to trim from.
 */
export const heuristicClipCandidates = (
  durationSeconds: number
): ClipCandidate[] => {
  if (durationSeconds < SUGGESTED_CLIP_MIN_SECONDS) {
    return [];
  }
  const window = Math.min(HEURISTIC_WINDOW_SECONDS, durationSeconds);
  const count = Math.max(
    1,
    Math.min(SUGGESTED_CLIP_LIMIT, Math.floor(durationSeconds / window))
  );
  const stride = durationSeconds / count;
  return Array.from({ length: count }, (_, index) => {
    const startSeconds = round(index * stride + (stride - window) / 2);
    return {
      endSeconds: round(startSeconds + window),
      label: `Rally ${index + 1}`,
      score: 0.3,
      startSeconds,
    };
  });
};

const bytesToBase64 = (bytes: Uint8Array) => {
  let binary = "";
  const chunk = 0x80_00;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCodePoint(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
};

interface Storyboard {
  image: string;
  tileStarts: number[];
}

const withToken = (url: string, token: null | string) => {
  if (!token || url.includes("token=")) {
    return url;
  }
  return `${url}${url.includes("?") ? "&" : "?"}token=${token}`;
};

const fetchStoryboard = async (
  env: ClipSuggestionEnv,
  playbackId: string,
  signed: boolean
): Promise<Storyboard | null> => {
  let token: null | string = null;
  if (signed) {
    if (!(env.MUX_SIGNING_KEY_ID && env.MUX_SIGNING_KEY_SECRET)) {
      return null;
    }
    token = await createMuxPlaybackToken(
      playbackId,
      env.MUX_SIGNING_KEY_ID,
      env.MUX_SIGNING_KEY_SECRET,
      60 * 10,
      "s"
    );
  }
  const metaResponse = await fetch(
    withToken(`${MUX_IMAGE_BASE_URL}/${playbackId}/storyboard.json`, token),
    { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
  );
  if (!metaResponse.ok) {
    return null;
  }
  const meta = (await metaResponse.json()) as {
    tiles?: { start?: number }[];
    url?: string;
  };
  const tileStarts = (meta.tiles ?? [])
    .map((tile) => Number(tile.start))
    .filter((start) => Number.isFinite(start));
  const imageUrl =
    meta.url ?? `${MUX_IMAGE_BASE_URL}/${playbackId}/storyboard.jpg`;
  const imageResponse = await fetch(withToken(imageUrl, token), {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!imageResponse.ok || tileStarts.length === 0) {
    return null;
  }
  const buffer = await imageResponse.arrayBuffer();
  return { image: bytesToBase64(new Uint8Array(buffer)), tileStarts };
};

const clipPrompt = (durationSeconds: number, tileStarts: number[]) =>
  [
    `This image is a storyboard grid of a ${Math.round(durationSeconds)}-second pickleball match recording.`,
    "Tiles run left to right, top to bottom. Tile start times in seconds, in order:",
    tileStarts.map((start) => Math.round(start)).join(", "),
    `Pick up to ${SUGGESTED_CLIP_LIMIT} segments worth sharing: long rallies, winners, dinking battles, celebrations.`,
    `Each segment must be ${SUGGESTED_CLIP_MIN_SECONDS} to ${SUGGESTED_CLIP_MAX_SECONDS} seconds long.`,
    'Reply only with JSON: {"clips":[{"startSeconds":number,"endSeconds":number,"label":"short title","score":0-1}]}',
  ].join("\n");

const geminiClipCandidates = async (
  env: ClipSuggestionEnv,
  storyboard: Storyboard,
  durationSeconds: number
): Promise<unknown[] | null> => {
  if (!env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return null;
  }
  const response = await fetch(
    `${GEMINI_API_BASE_URL}/models/${GEMINI_CLIP_MODEL}:generateContent`,
    {
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: clipPrompt(durationSeconds, storyboard.tileStarts) },
              {
                inline_data: {
                  data: storyboard.image,
                  mime_type: "image/jpeg",
                },
              },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0.2,
        },
      }),
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": env.GOOGLE_GENERATIVE_AI_API_KEY,
      },
      method: "POST",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    }
  );
  if (!response.ok) {
    return null;
  }
  const result = (await response.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const text = result.candidates?.[0]?.content?.parts?.[0]?.text;
  const parsed = parseGemmaJsonResponse<{ clips?: unknown[] } | unknown[]>(
    text
  );
  if (Array.isArray(parsed)) {
    return parsed;
  }
  return Array.isArray(parsed?.clips) ? parsed.clips : null;
};

const aiClipCandidates = async (
  env: ClipSuggestionEnv,
  playbackId: string,
  signed: boolean,
  durationSeconds: number
): Promise<ClipCandidate[]> => {
  try {
    const storyboard = await fetchStoryboard(env, playbackId, signed);
    if (!storyboard) {
      return [];
    }
    const raw = await geminiClipCandidates(env, storyboard, durationSeconds);
    return raw ? normalizeClipCandidates(raw, durationSeconds) : [];
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "suggested_clips_ai_failed",
        message: error instanceof Error ? error.message : "unknown error",
      })
    );
    return [];
  }
};

export interface ClipSuggestionResult {
  clips: (typeof videoSuggestedClip.$inferSelect)[];
  source: ClipSuggestionSource | null;
  status: "failed" | "pending" | "ready";
}

/** The stored suggestions for a video, in playback order, without dismissed ones. */
export const listSuggestedClips = async (db: Db, videoId: string) => {
  const rows = await db
    .select()
    .from(videoSuggestedClip)
    .where(eq(videoSuggestedClip.videoId, videoId))
    .orderBy(asc(videoSuggestedClip.startSeconds));
  return rows.filter((row) => row.status !== "dismissed");
};

/**
 * Finds highlight segments for a ready video and replaces its open
 * suggestions. Uses Gemini on the Mux storyboard when configured and
 * falls back to evenly spaced windows otherwise. Accepted and dismissed
 * suggestions are kept so re-running never undoes the player's choices.
 */
export const analyzeSuggestedClips = async (
  env: ClipSuggestionEnv,
  db: Db,
  videoId: string
): Promise<ClipSuggestionResult> => {
  const [record] = await db
    .select({
      durationSeconds: video.durationSeconds,
      muxPlaybackId: video.muxPlaybackId,
      muxPlaybackPolicy: video.muxPlaybackPolicy,
      status: video.status,
    })
    .from(video)
    .where(eq(video.id, videoId))
    .limit(1);
  if (!record || record.status !== "ready") {
    if (record) {
      await db
        .update(video)
        .set({ clipSuggestionsStatus: "pending" })
        .where(eq(video.id, videoId));
    }
    return { clips: [], source: null, status: "pending" };
  }
  const duration = record.durationSeconds ?? 0;
  let source: ClipSuggestionSource = "gemini";
  let candidates = record.muxPlaybackId
    ? await aiClipCandidates(
        env,
        record.muxPlaybackId,
        record.muxPlaybackPolicy === "signed",
        duration
      )
    : [];
  if (candidates.length === 0) {
    source = "heuristic";
    candidates = heuristicClipCandidates(duration);
  }
  await db
    .delete(videoSuggestedClip)
    .where(
      and(
        eq(videoSuggestedClip.videoId, videoId),
        eq(videoSuggestedClip.status, "suggested")
      )
    );
  if (candidates.length > 0) {
    await db.insert(videoSuggestedClip).values(
      candidates.map((candidate) => ({
        ...candidate,
        id: createId(),
        source,
        videoId,
      }))
    );
  }
  const status = candidates.length > 0 ? "ready" : "failed";
  await db
    .update(video)
    .set({ clipSuggestionsStatus: status })
    .where(eq(video.id, videoId));
  return {
    clips: await listSuggestedClips(db, videoId),
    source,
    status,
  };
};

/** Runs clip analysis after the response so uploads and webhooks stay fast. */
export const queueClipSuggestions = (c: Context<AppEnv>, videoId: string) => {
  runInBackground(c, analyzeSuggestedClips(c.env, createDb(c.env.DB), videoId));
};
