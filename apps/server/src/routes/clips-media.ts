import { createDb } from "@rallycaststv/db";
import { video } from "@rallycaststv/db/schema/domain";
import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { Hono } from "hono";

import {
  CLIP_MEDIA_CACHE_CONTROL,
  clipMediaKeys,
  getClipBucket,
  verifyPrivateClipToken,
} from "../lib/clip-media";
import type { AppEnv } from "../lib/types";

const VIDEO_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/u;
const EXPOSE_HEADERS =
  "Accept-Ranges, Content-Disposition, Content-Length, Content-Range, Content-Type, ETag";
const MEDIA_FILES = new Map<string, string>([
  ["clip.mp4", "video/mp4"],
  ["thumbnail.webp", "image/webp"],
  ["animated.webp", "image/webp"],
]);

const commonHeaders = (
  contentType?: string,
  etag?: string,
  contentDisposition?: null | string,
  isPrivate = false
) => {
  const headers = new Headers({
    "Accept-Ranges": "bytes",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Expose-Headers": EXPOSE_HEADERS,
    "Cache-Control": isPrivate ? "private, no-store" : CLIP_MEDIA_CACHE_CONTROL,
    "Cross-Origin-Resource-Policy": "cross-origin",
  });
  if (contentType) {
    headers.set("Content-Type", contentType);
  }
  if (etag) {
    headers.set("ETag", etag);
  }
  if (contentDisposition) {
    headers.set("Content-Disposition", contentDisposition);
  }
  return headers;
};

const corsHeaders = () => {
  const headers = commonHeaders();
  headers.set("Access-Control-Allow-Headers", "Range, If-None-Match");
  headers.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  headers.set("Access-Control-Max-Age", "86400");
  return headers;
};

const toStrongEtag = (object: R2Object) => {
  const raw = (object.httpEtag || object.etag).trim().replace(/^W\//u, "");
  return raw.startsWith('"') && raw.endsWith('"') ? raw : `"${raw}"`;
};

const normalizeEtagValue = (value: string) =>
  value.trim().replace(/^W\//u, "").replaceAll(/^"|"$/gu, "");

const matchesIfNoneMatch = (
  header: string | undefined,
  etag: string
): boolean => {
  if (!header) {
    return false;
  }
  const candidate = normalizeEtagValue(etag);
  return header.split(",").some((part) => {
    const value = part.trim();
    if (!value) {
      return false;
    }
    return value === "*" || normalizeEtagValue(value) === candidate;
  });
};

interface ParsedRange {
  end: number;
  start: number;
}

const parseSuffixRange = (
  suffixText: string,
  size: number
): ParsedRange | "invalid" => {
  const suffixLength = Number(suffixText);
  if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
    return "invalid";
  }
  return {
    end: size - 1,
    start: Math.max(size - suffixLength, 0),
  };
};

const parseStartRange = (
  startText: string,
  endText: string,
  size: number
): ParsedRange | "invalid" => {
  const start = Number(startText);
  if (!Number.isSafeInteger(start) || start >= size) {
    return "invalid";
  }
  if (!endText) {
    return { end: size - 1, start };
  }
  const requestedEnd = Number(endText);
  if (!Number.isSafeInteger(requestedEnd) || requestedEnd < start) {
    return "invalid";
  }
  return { end: Math.min(requestedEnd, size - 1), start };
};

const parseRange = (
  header: string | undefined,
  size: number
): null | ParsedRange | "invalid" => {
  if (header === undefined) {
    return null;
  }
  const match = /^bytes=(?<spec>.+)$/iu.exec(header.trim());
  const spec = match?.groups?.spec?.trim() ?? "";
  if (!spec || spec.includes(",") || size <= 0) {
    return "invalid";
  }
  const bounds = /^(?<start>\d*)-(?<end>\d*)$/u.exec(spec);
  if (!bounds?.groups) {
    return "invalid";
  }
  const startText = bounds.groups.start ?? "";
  const endText = bounds.groups.end ?? "";
  if (!startText && !endText) {
    return "invalid";
  }
  if (!startText) {
    return parseSuffixRange(endText, size);
  }
  return parseStartRange(startText, endText, size);
};

const getDefaultCache = (): Cache | null => {
  try {
    return caches.default ?? null;
  } catch {
    return null;
  }
};

interface CachedClip {
  cache: Cache;
  cacheKey: string;
  hit: Response | null;
}

const findCachedClip = async (
  url: string,
  cacheQuery: string
): Promise<CachedClip | null> => {
  const cache = getDefaultCache();
  if (!cache) {
    return null;
  }
  const cacheUrl = new URL(url);
  cacheUrl.search = cacheQuery;
  const cacheKey = cacheUrl.toString();
  try {
    const hit = await cache.match(cacheKey);
    return { cache, cacheKey, hit: hit ?? null };
  } catch {
    return null;
  }
};

const storeCachedClip = async (
  c: Context<AppEnv>,
  cache: Cache,
  cacheKey: string,
  response: Response
): Promise<void> => {
  try {
    const put = cache.put(cacheKey, response.clone());
    try {
      c.executionCtx.waitUntil(put);
    } catch {
      try {
        await put;
      } catch {
        // Cache API is best-effort; serving the R2 response still succeeds.
      }
    }
  } catch {
    // Cache API is best-effort; serving the R2 response still succeeds.
  }
};

const notFound = () => {
  const headers = commonHeaders();
  headers.set("Cache-Control", "no-store");
  return new Response(null, { headers, status: 404 });
};

interface ClipObject {
  bucket: R2Bucket;
  contentDisposition: null | string;
  contentType: string;
  isPrivate: boolean;
  key: string;
  object: R2Object;
}

interface PublicClipRow {
  ownerUserId: string;
  r2Key: null | string;
  status: string;
  visibility: string;
}

const isPublicClip = (record: PublicClipRow, clipKey: string) =>
  record.status === "ready" &&
  record.visibility === "public" &&
  record.r2Key === clipKey;

const lookupClipObject = async (
  c: Context<AppEnv>
): Promise<ClipObject | Response> => {
  const videoId = c.req.param("videoId") ?? "";
  const filename = c.req.param("filename") ?? "";
  const contentType = MEDIA_FILES.get(filename);
  if (!VIDEO_ID_PATTERN.test(videoId) || !contentType) {
    return notFound();
  }
  const bucket = getClipBucket(c.env);
  if (!bucket) {
    return notFound();
  }
  const keys = clipMediaKeys(videoId);
  const db = createDb(c.env.DB);
  const [record] = await db
    .select({
      ownerUserId: video.ownerUserId,
      r2Key: video.r2Key,
      status: video.status,
      visibility: video.visibility,
    })
    .from(video)
    .where(eq(video.id, videoId))
    .limit(1);
  if (!record) {
    return notFound();
  }
  // Visibility and deletion are checked against D1 on every request, before
  // the edge cache is consulted, so unpublishing revokes cached media too.
  const isPublic = isPublicClip(record, keys.clip);
  let isPrivate = false;
  if (!isPublic) {
    const hasPrivateClip =
      record.status === "ready" && record.r2Key === keys.clip;
    if (!hasPrivateClip) {
      return notFound();
    }
    const authorized = await verifyPrivateClipToken(
      c.env.BETTER_AUTH_SECRET,
      c.req.query("token"),
      { ownerUserId: record.ownerUserId, videoId }
    );
    if (!authorized) {
      return notFound();
    }
    isPrivate = true;
  }
  const key = `clips/${videoId}/${filename}`;
  const object = await bucket.head(key);
  if (!object) {
    return notFound();
  }
  const contentDisposition =
    filename === "clip.mp4" && c.req.query("download") === "1"
      ? `attachment; filename="rallycasts-${videoId}.mp4"`
      : null;
  return {
    bucket,
    contentDisposition,
    contentType,
    isPrivate,
    key,
    object,
  };
};

const metadataResponse = (
  c: Context<AppEnv>,
  lookup: ClipObject,
  etag: string
): null | Response => {
  const { contentType, contentDisposition, isPrivate, object } = lookup;
  if (matchesIfNoneMatch(c.req.header("If-None-Match"), etag)) {
    return new Response(null, {
      headers: commonHeaders(contentType, etag, contentDisposition, isPrivate),
      status: 304,
    });
  }
  if (c.req.method === "HEAD") {
    const headers = commonHeaders(
      contentType,
      etag,
      contentDisposition,
      isPrivate
    );
    headers.set("Content-Length", String(object.size));
    return new Response(null, { headers, status: 200 });
  }
  return null;
};

const invalidRangeResponse = (
  etag: string,
  contentDisposition: null | string,
  size: number,
  isPrivate: boolean
) => {
  const headers = commonHeaders(undefined, etag, contentDisposition, isPrivate);
  headers.set("Content-Range", `bytes */${size}`);
  headers.set("Content-Length", "0");
  return new Response(null, { headers, status: 416 });
};

const cacheKeyFor = (contentDisposition: null | string, etag: string) => {
  const params = new URLSearchParams({ etag, full: "1" });
  if (contentDisposition) {
    params.set("download", "1");
  }
  return `?${params.toString()}`;
};

const streamClipResponse = async (
  c: Context<AppEnv>,
  lookup: ClipObject,
  etag: string,
  range: null | ParsedRange
): Promise<Response> => {
  const { bucket, contentDisposition, contentType, isPrivate, key, object } =
    lookup;
  const start = range?.start ?? 0;
  const end = range?.end ?? Math.max(object.size - 1, 0);
  const length = range ? end - start + 1 : object.size;

  // Only non-ranged 200 responses for public clips are cached. Ranged
  // requests always read from R2 so a full-span range (`bytes=0-`) still
  // returns 206 with Content-Range even after an ordinary GET populated the
  // cache. Private owner tokens bypass the Cache API entirely.
  const canUseCache = !isPrivate && range === null;
  const cached = canUseCache
    ? await findCachedClip(c.req.url, cacheKeyFor(contentDisposition, etag))
    : null;
  if (cached?.hit) {
    return new Response(cached.hit.body, {
      headers: new Headers(cached.hit.headers),
      status: cached.hit.status,
    });
  }

  const rangedObject = range
    ? await bucket.get(key, {
        range: { length: end - start + 1, offset: start },
      })
    : await bucket.get(key);
  if (!rangedObject) {
    return notFound();
  }

  const headers = commonHeaders(
    contentType,
    etag,
    contentDisposition,
    isPrivate
  );
  headers.set("Content-Length", String(length));
  if (range) {
    headers.set("Content-Range", `bytes ${start}-${end}/${object.size}`);
  }
  const response = new Response(rangedObject.body, {
    headers,
    status: range ? 206 : 200,
  });

  if (cached) {
    await storeCachedClip(c, cached.cache, cached.cacheKey, response);
  }

  return response;
};

export const clipsMediaRouter = new Hono<AppEnv>()
  .options(
    "/:videoId/:filename",
    () => new Response(null, { headers: corsHeaders(), status: 204 })
  )
  .on(["GET", "HEAD"], "/:videoId/:filename", async (c) => {
    const lookup = await lookupClipObject(c);
    if (lookup instanceof Response) {
      return lookup;
    }
    const etag = toStrongEtag(lookup.object);
    const meta = metadataResponse(c, lookup, etag);
    if (meta) {
      return meta;
    }
    const range = parseRange(c.req.header("Range"), lookup.object.size);
    if (range === "invalid") {
      return invalidRangeResponse(
        etag,
        lookup.contentDisposition,
        lookup.object.size,
        lookup.isPrivate
      );
    }
    return streamClipResponse(c, lookup, etag, range);
  });
