import type { createDb } from "@rallycaststv/db";
import { video } from "@rallycaststv/db/schema/domain";
import { and, eq, isNull, like, lt, ne, not, or } from "drizzle-orm";

import {
  CLIP_MEDIA_CACHE_CONTROL,
  clipMediaKeys,
  getClipBucket,
} from "./clip-media";
import { deleteMuxAsset } from "./mux-client";
import { resolveMediaBaseUrl } from "./public-data";

export interface ClipExportMessage {
  muxAssetId: string;
  muxPlaybackId?: null | string;
  videoId: string;
}

export interface ClipExportEnv {
  BETTER_AUTH_URL?: string;
  CLIPS_BUCKET?: R2Bucket;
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
const CLIP_MULTIPART_PART_SIZE = 5 * 1024 * 1024;
const EXPORT_CLAIM_PREFIX = "r2_exporting:";
const EXPORT_CLAIM_TTL_MS = 15 * 60 * 1000;
const DEFAULT_MUX_STATUS = "ready";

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

const uploadClipObject = (
  bucket: R2Bucket,
  key: string,
  body: ArrayBuffer | ReadableStream | Uint8Array,
  contentType: string
) =>
  bucket.put(key, body, {
    httpMetadata: {
      cacheControl: CLIP_MEDIA_CACHE_CONTROL,
      contentType,
    },
  });

/**
 * Streams an unknown-length clip into R2 with bounded memory. Clips up to one
 * multipart part use a single put; larger clips switch to multipart uploads so
 * an allowed clip never needs two full-size in-memory buffers.
 */
const uploadUnknownLengthClip = async (
  bucket: R2Bucket,
  clipKey: string,
  body: ReadableStream
) => {
  const multipart: { active: R2MultipartUpload | null } = { active: null };
  const part = new Uint8Array(CLIP_MULTIPART_PART_SIZE);
  let filled = 0;
  let partNumber = 1;
  let totalBytes = 0;
  const uploadedParts: R2UploadedPart[] = [];

  const startUpload = async () => {
    multipart.active ??= await bucket.createMultipartUpload(clipKey, {
      httpMetadata: {
        cacheControl: CLIP_MEDIA_CACHE_CONTROL,
        contentType: "video/mp4",
      },
    });
    return multipart.active;
  };

  const flushPart = async () => {
    if (filled === 0) {
      return;
    }
    const activeUpload = await startUpload();
    uploadedParts.push(
      await activeUpload.uploadPart(partNumber, part.slice(0, filled))
    );
    partNumber += 1;
    filled = 0;
  };

  try {
    for await (const value of body) {
      const chunk = value as Uint8Array;
      totalBytes += chunk.byteLength;
      if (totalBytes > MAX_CLIP_BYTES) {
        throw new Error(
          `Mux clip exceeds the ${MAX_CLIP_BYTES}-byte R2 export limit`
        );
      }
      let offset = 0;
      while (offset < chunk.byteLength) {
        const remainingPart = CLIP_MULTIPART_PART_SIZE - filled;
        const remainingChunk = chunk.byteLength - offset;
        const copyLength = Math.min(remainingPart, remainingChunk);
        part.set(chunk.subarray(offset, offset + copyLength), filled);
        filled += copyLength;
        offset += copyLength;
        if (filled === CLIP_MULTIPART_PART_SIZE) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- Parts upload sequentially to keep memory bounded.
          await flushPart();
        }
      }
    }
    const activeUpload = multipart.active;
    if (activeUpload) {
      await flushPart();
      await activeUpload.complete(uploadedParts);
      return;
    }
    await uploadClipObject(bucket, clipKey, part.slice(0, filled), "video/mp4");
  } catch (error) {
    const activeUpload = multipart.active;
    if (activeUpload) {
      await Promise.allSettled([activeUpload.abort()]);
    }
    throw error;
  }
};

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
    if (!clipResponse.body) {
      throw new Error("Mux clip response has no body");
    }
    await uploadUnknownLengthClip(bucket, clipKey, clipResponse.body);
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
    uploadClipObject(bucket, clipKey, fixedLengthStream.readable, "video/mp4"),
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
    await uploadClipObject(bucket, animatedKey, animatedBytes, "image/webp");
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
  claimValue: string;
  clipKey: string;
  env: ClipExportEnv;
  muxAssetId: string;
  nextThumbnailUrl: string | null;
  videoId: string;
}

export const swapClipOffMux = async (
  db: Db,
  params: ClipSwapParams
): Promise<boolean> => {
  const { claimValue, clipKey, env, muxAssetId, nextThumbnailUrl } = params;
  const [updated] = await db
    .update(video)
    .set({
      muxAssetId: null,
      muxPlaybackId: null,
      muxPlaybackPolicy: null,
      muxStatus: "r2_exported",
      muxUploadId: null,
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
        eq(video.muxStatus, claimValue),
        ne(video.status, "deleted")
      )
    )
    .returning({ id: video.id });

  if (!updated) {
    return false;
  }

  if (!(env.MUX_TOKEN_ID && env.MUX_TOKEN_SECRET)) {
    return true;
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
  return true;
};

const normalizePreviousMuxStatus = (muxStatus: null | string) =>
  !muxStatus || muxStatus.startsWith(EXPORT_CLAIM_PREFIX)
    ? DEFAULT_MUX_STATUS
    : muxStatus;

/**
 * Atomically claims the single export slot for a clip before any R2 writes.
 * A concurrent delivery sees the fresh claim and exits without touching the
 * deterministic object keys; a stale claim (crashed worker) can be taken over
 * after the lease expires.
 */
type ClipExportClaim =
  | { claimValue: string; kind: "claimed" }
  | { kind: "busy"; retryAfterSeconds: number }
  | { kind: "unavailable" };

export type ClipExportOutcome =
  | { retryAfterSeconds: number; status: "retry" }
  | { status: "exported" }
  | { status: "skipped" };

const claimRetryOutcome = (
  claim: { kind: "busy"; retryAfterSeconds: number } | { kind: "unavailable" }
): ClipExportOutcome =>
  claim.kind === "busy"
    ? { retryAfterSeconds: claim.retryAfterSeconds, status: "retry" }
    : { status: "skipped" };

const claimClipExport = async (
  db: Db,
  videoId: string,
  muxAssetId: string
): Promise<ClipExportClaim> => {
  const claimValue = `${EXPORT_CLAIM_PREFIX}${Date.now() + EXPORT_CLAIM_TTL_MS}:${crypto.randomUUID()}`;
  const staleBefore = new Date(Date.now() - EXPORT_CLAIM_TTL_MS);
  const [claimed] = await db
    .update(video)
    .set({ muxStatus: claimValue, updatedAt: new Date() })
    .where(
      and(
        eq(video.id, videoId),
        eq(video.visibility, "public"),
        isNull(video.r2Key),
        eq(video.muxAssetId, muxAssetId),
        ne(video.status, "deleted"),
        or(
          isNull(video.muxStatus),
          not(like(video.muxStatus, `${EXPORT_CLAIM_PREFIX}%`)),
          isNull(video.updatedAt),
          lt(video.updatedAt, staleBefore)
        )
      )
    )
    .returning({ id: video.id });
  if (claimed) {
    return { claimValue, kind: "claimed" };
  }
  const [current] = await db
    .select({
      muxAssetId: video.muxAssetId,
      muxStatus: video.muxStatus,
      r2Key: video.r2Key,
      status: video.status,
      updatedAt: video.updatedAt,
      visibility: video.visibility,
    })
    .from(video)
    .where(eq(video.id, videoId))
    .limit(1);
  const hasActiveClaim =
    current !== undefined &&
    current.status !== "deleted" &&
    current.visibility === "public" &&
    current.r2Key === null &&
    current.muxAssetId === muxAssetId &&
    current.muxStatus?.startsWith(EXPORT_CLAIM_PREFIX) &&
    current.updatedAt !== null &&
    current.updatedAt.getTime() >= staleBefore.getTime();
  if (!hasActiveClaim) {
    return { kind: "unavailable" };
  }
  const retryAfterMs =
    current.updatedAt.getTime() + EXPORT_CLAIM_TTL_MS - Date.now();
  const maxRetrySeconds = Math.ceil(EXPORT_CLAIM_TTL_MS / 1000) + 1;
  return {
    kind: "busy",
    retryAfterSeconds: Math.min(
      Math.max(1, Math.ceil(retryAfterMs / 1000) + 1),
      maxRetrySeconds
    ),
  };
};

/**
 * Deletes only objects owned by an execution that still holds the claim and
 * has not committed the swap. Losing or superseded executions leave the
 * deterministic keys untouched.
 */
const releaseFailedExport = async (
  db: Db,
  bucket: R2Bucket,
  params: {
    claimValue: string;
    previousMuxStatus: string;
    uploadedKeys: string[];
    videoId: string;
  }
): Promise<boolean> => {
  const { claimValue, previousMuxStatus, uploadedKeys, videoId } = params;
  const [current] = await db
    .select({ muxStatus: video.muxStatus, r2Key: video.r2Key })
    .from(video)
    .where(eq(video.id, videoId))
    .limit(1);
  if (!current || current.r2Key !== null || current.muxStatus !== claimValue) {
    return false;
  }
  await Promise.allSettled(uploadedKeys.map((key) => bucket.delete(key)));
  const [released] = await db
    .update(video)
    .set({ muxStatus: previousMuxStatus, updatedAt: new Date() })
    .where(
      and(
        eq(video.id, videoId),
        eq(video.muxStatus, claimValue),
        isNull(video.r2Key)
      )
    )
    .returning({ id: video.id });
  return Boolean(released);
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
): Promise<ClipExportOutcome> => {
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
    return { status: "skipped" };
  }

  const bucket = getClipBucket(env);
  if (!bucket) {
    throw new Error("Media bucket is not configured");
  }
  const playbackId = message.muxPlaybackId ?? record.muxPlaybackId;
  if (!playbackId) {
    throw new Error("Mux playback ID is missing for clip export");
  }

  const claim = await claimClipExport(db, record.id, message.muxAssetId);
  if (claim.kind !== "claimed") {
    return claimRetryOutcome(claim);
  }
  const { claimValue } = claim;
  const previousMuxStatus = normalizePreviousMuxStatus(record.muxStatus);

  const keys = clipMediaKeys(record.id);
  const uploadedKeys: string[] = [];

  try {
    const clipResponse = await fetchRequired(
      `${MUX_STREAM_BASE_URL}/${encodeURIComponent(playbackId)}/highest.mp4`,
      "Mux clip"
    );
    await uploadClipStream(bucket, keys.clip, clipResponse);
    uploadedKeys.push(keys.clip);

    const mediaBaseUrl = resolveMediaBaseUrl({
      BETTER_AUTH_URL: env.BETTER_AUTH_URL,
    });
    let nextThumbnailUrl = record.thumbnailUrl;
    try {
      const thumbnailResponse = await fetchRequired(
        `${MUX_IMAGE_BASE_URL}/${encodeURIComponent(playbackId)}/thumbnail.webp?time=${record.thumbnailTimeSeconds ?? 1}`,
        "Mux clip thumbnail"
      );
      const thumbnailBytes = new Uint8Array(
        await thumbnailResponse.arrayBuffer()
      );
      await uploadClipObject(
        bucket,
        keys.thumbnail,
        thumbnailBytes,
        "image/webp"
      );
      uploadedKeys.push(keys.thumbnail);
      if (!nextThumbnailUrl) {
        nextThumbnailUrl = `${mediaBaseUrl}/${keys.thumbnail}`;
      }
    } catch (error) {
      if (!nextThumbnailUrl) {
        throw error;
      }
      console.warn(
        JSON.stringify({
          event: "clip_export_thumbnail_fallback_failed",
          message: error instanceof Error ? error.message : "unknown error",
          videoId: record.id,
        })
      );
    }

    const animatedUploaded = await exportAnimatedPreview(
      bucket,
      playbackId,
      keys.animated,
      record.id
    );
    if (animatedUploaded) {
      uploadedKeys.push(keys.animated);
    }

    const swapped = await swapClipOffMux(db, {
      claimValue,
      clipKey: keys.clip,
      env,
      muxAssetId: message.muxAssetId,
      nextThumbnailUrl,
      videoId: record.id,
    });
    if (!swapped) {
      const released = await releaseFailedExport(db, bucket, {
        claimValue,
        previousMuxStatus,
        uploadedKeys,
        videoId: record.id,
      });
      return released
        ? { retryAfterSeconds: 1, status: "retry" }
        : { status: "skipped" };
    }
    return { status: "exported" };
  } catch (error) {
    await releaseFailedExport(db, bucket, {
      claimValue,
      previousMuxStatus,
      uploadedKeys,
      videoId: record.id,
    });
    throw error;
  }
};
