import type { createDb } from "@rallycaststv/db";
import { video } from "@rallycaststv/db/schema/domain";
import { and, eq, isNull, ne } from "drizzle-orm";

import { deleteMuxAsset } from "./mux-client";
import { resolveMediaBaseUrl } from "./public-data";

export interface ClipExportMessage {
  muxAssetId: string;
  muxPlaybackId?: null | string;
  videoId: string;
}

export interface ClipExportEnv {
  BETTER_AUTH_URL?: string;
  MEDIA_BUCKET?: R2Bucket;
  MUX_TOKEN_ID?: string;
  MUX_TOKEN_SECRET?: string;
  R2_PUBLIC_URL?: string;
}

type Db = ReturnType<typeof createDb>;

const MUX_STREAM_BASE_URL = "https://stream.mux.com";
const MUX_IMAGE_BASE_URL = "https://image.mux.com";
const CLIP_FETCH_TIMEOUT_MS = 120_000;
const MAX_CLIP_BYTES = 100 * 1024 * 1024;
const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

const getRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;

const isHighestRendition = (record: Record<string, unknown>) =>
  record.resolution === "highest" ||
  record.name === "highest" ||
  record.name === "highest.mp4";

const hasReadyRendition = (
  record: Record<string, unknown>,
  parentStatus: unknown
) => {
  if (!isHighestRendition(record)) {
    return false;
  }
  const { status: recordStatus } = record;
  let status = "ready";
  if (typeof recordStatus === "string") {
    status = recordStatus;
  } else if (typeof parentStatus === "string") {
    status = parentStatus;
  }
  return status === "ready";
};

/**
 * True when a Mux asset payload includes a ready `highest` static rendition
 * (the `highest.mp4` file exported to R2).
 */
export const hasReadyHighestStaticRendition = (data: unknown): boolean => {
  const root = getRecord(data);
  if (!root) {
    return false;
  }
  const staticRenditions = root.static_renditions;
  if (Array.isArray(staticRenditions)) {
    return staticRenditions.some((item) => {
      const record = getRecord(item);
      return record ? hasReadyRendition(record, record.status) : false;
    });
  }
  const record = getRecord(staticRenditions);
  if (!record) {
    return hasReadyRendition(root, root.status);
  }
  const { files } = record;
  if (Array.isArray(files) && files.length > 0) {
    return files.some((file) => {
      const entry = getRecord(file);
      return entry ? hasReadyRendition(entry, record.status) : false;
    });
  }
  return hasReadyRendition(record, record.status);
};

const uploadImmutable = (
  bucket: R2Bucket,
  key: string,
  body: ArrayBuffer | ReadableStream | Uint8Array,
  contentType: string
) =>
  bucket.put(key, body, {
    httpMetadata: {
      cacheControl: IMMUTABLE_CACHE_CONTROL,
      contentType,
    },
  });

const fetchRequired = async (url: string, label: string) => {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(CLIP_FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`${label} fetch failed: ${response.status}`);
  }
  return response;
};

const uploadClipStream = async (
  bucket: R2Bucket,
  clipKey: string,
  clipResponse: Response
) => {
  const contentLengthHeader = clipResponse.headers.get("content-length");
  if (contentLengthHeader === null) {
    const clipBytes = new Uint8Array(await clipResponse.arrayBuffer());
    if (clipBytes.byteLength > MAX_CLIP_BYTES) {
      throw new Error(
        `Mux clip exceeds the ${MAX_CLIP_BYTES}-byte R2 export limit`
      );
    }
    await uploadImmutable(bucket, clipKey, clipBytes, "video/mp4");
    return;
  }

  const contentLength = Number(contentLengthHeader);
  if (
    !Number.isSafeInteger(contentLength) ||
    contentLength < 0 ||
    contentLength > MAX_CLIP_BYTES
  ) {
    throw new Error(
      `Mux clip has an invalid or oversized content length: ${contentLengthHeader}`
    );
  }
  if (!clipResponse.body) {
    throw new Error("Mux clip response has no body");
  }
  const fixedLengthStream = new FixedLengthStream(contentLength);
  await Promise.all([
    uploadImmutable(bucket, clipKey, fixedLengthStream.readable, "video/mp4"),
    clipResponse.body.pipeTo(fixedLengthStream.writable),
  ]);
};

const exportAnimatedPreview = async (
  bucket: R2Bucket,
  playbackId: string,
  animatedKey: string,
  videoId: string
): Promise<boolean> => {
  try {
    const animatedResponse = await fetch(
      `${MUX_IMAGE_BASE_URL}/${encodeURIComponent(playbackId)}/animated.webp?width=640&fps=12`,
      { signal: AbortSignal.timeout(CLIP_FETCH_TIMEOUT_MS) }
    );
    if (!animatedResponse.ok) {
      console.warn(
        JSON.stringify({
          event: "clip_export_animated_preview_failed",
          status: animatedResponse.status,
          videoId,
        })
      );
      return false;
    }
    const animatedBytes = new Uint8Array(await animatedResponse.arrayBuffer());
    await uploadImmutable(bucket, animatedKey, animatedBytes, "image/webp");
    return true;
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: "clip_export_animated_preview_failed",
        message: error instanceof Error ? error.message : "unknown error",
        videoId,
      })
    );
    return false;
  }
};

interface ClipSwapParams {
  bucket: R2Bucket;
  clipKey: string;
  env: ClipExportEnv;
  muxAssetId: string;
  nextThumbnailUrl: string | null;
  uploadedKeys: string[];
  videoId: string;
}

const swapClipOffMux = async (
  db: Db,
  params: ClipSwapParams
): Promise<void> => {
  const { bucket, clipKey, env, muxAssetId, nextThumbnailUrl, uploadedKeys } =
    params;
  const [updated] = await db
    .update(video)
    .set({
      muxAssetId: null,
      muxPlaybackId: null,
      muxPlaybackPolicy: null,
      muxStatus: "r2_exported",
      r2Key: clipKey,
      thumbnailUrl: nextThumbnailUrl,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(video.id, params.videoId),
        eq(video.visibility, "public"),
        isNull(video.r2Key),
        eq(video.muxAssetId, muxAssetId),
        ne(video.status, "deleted")
      )
    )
    .returning({ id: video.id });

  if (!updated) {
    await Promise.allSettled(uploadedKeys.map((key) => bucket.delete(key)));
    return;
  }

  if (!(env.MUX_TOKEN_ID && env.MUX_TOKEN_SECRET)) {
    return;
  }
  try {
    const deleted = await deleteMuxAsset(
      muxAssetId,
      env.MUX_TOKEN_ID,
      env.MUX_TOKEN_SECRET
    );
    if (!deleted) {
      console.warn(
        JSON.stringify({
          event: "clip_export_mux_delete_failed",
          muxAssetId,
          videoId: params.videoId,
        })
      );
    }
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: "clip_export_mux_delete_failed",
        message: error instanceof Error ? error.message : "unknown error",
        muxAssetId,
        videoId: params.videoId,
      })
    );
  }
};

/**
 * Streams the Mux `highest.mp4` static rendition, thumbnail, and animated
 * preview into R2, then atomically swaps the DB row off Mux and deletes the
 * Mux clip asset. Safe to run more than once for the same clip.
 */
export const exportClipToR2 = async (
  env: ClipExportEnv,
  db: Db,
  message: ClipExportMessage
): Promise<void> => {
  const [record] = await db
    .select()
    .from(video)
    .where(eq(video.id, message.videoId))
    .limit(1);

  if (
    !record ||
    record.status === "deleted" ||
    record.sourceVideoId === null ||
    record.visibility !== "public" ||
    record.r2Key ||
    record.muxAssetId !== message.muxAssetId
  ) {
    return;
  }

  const bucket = env.MEDIA_BUCKET;
  if (!bucket) {
    throw new Error("Media bucket is not configured");
  }
  const playbackId = message.muxPlaybackId ?? record.muxPlaybackId;
  if (!playbackId) {
    throw new Error("Mux playback ID is missing for clip export");
  }

  const clipKey = `clips/${record.id}/clip.mp4`;
  const thumbnailKey = `clips/${record.id}/thumbnail.webp`;
  const animatedKey = `clips/${record.id}/animated.webp`;
  const uploadedKeys: string[] = [];

  try {
    const clipResponse = await fetchRequired(
      `${MUX_STREAM_BASE_URL}/${encodeURIComponent(playbackId)}/highest.mp4`,
      "Mux clip"
    );
    await uploadClipStream(bucket, clipKey, clipResponse);
    uploadedKeys.push(clipKey);

    const mediaBaseUrl = resolveMediaBaseUrl({
      BETTER_AUTH_URL: env.BETTER_AUTH_URL,
    });
    let nextThumbnailUrl = record.thumbnailUrl;
    if (!nextThumbnailUrl) {
      const thumbnailResponse = await fetchRequired(
        `${MUX_IMAGE_BASE_URL}/${encodeURIComponent(playbackId)}/thumbnail.webp?time=${record.thumbnailTimeSeconds ?? 1}`,
        "Mux clip thumbnail"
      );
      const thumbnailBytes = new Uint8Array(
        await thumbnailResponse.arrayBuffer()
      );
      await uploadImmutable(bucket, thumbnailKey, thumbnailBytes, "image/webp");
      uploadedKeys.push(thumbnailKey);
      nextThumbnailUrl = `${mediaBaseUrl}/clips/${record.id}/thumbnail.webp`;
    }

    const animatedUploaded = await exportAnimatedPreview(
      bucket,
      playbackId,
      animatedKey,
      record.id
    );
    if (animatedUploaded) {
      uploadedKeys.push(animatedKey);
    }

    await swapClipOffMux(db, {
      bucket,
      clipKey,
      env,
      muxAssetId: message.muxAssetId,
      nextThumbnailUrl,
      uploadedKeys,
      videoId: record.id,
    });
  } catch (error) {
    await Promise.allSettled(uploadedKeys.map((key) => bucket.delete(key)));
    throw error;
  }
};
