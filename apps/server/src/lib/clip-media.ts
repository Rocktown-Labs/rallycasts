export interface ClipBucketEnv {
  CLIPS_BUCKET?: R2Bucket;
  MEDIA_BUCKET?: R2Bucket;
}

/**
 * Clips live in a private bucket in production so they can only be reached
 * through the visibility-checked `/clips` Worker route. Non-prod stages and
 * tests reuse the media bucket, which has no public custom domain there.
 */
export const getClipBucket = (env: ClipBucketEnv): R2Bucket | undefined =>
  env.CLIPS_BUCKET ?? env.MEDIA_BUCKET;

export const clipMediaKeys = (videoId: string) => ({
  animated: `clips/${videoId}/animated.webp`,
  clip: `clips/${videoId}/clip.mp4`,
  thumbnail: `clips/${videoId}/thumbnail.webp`,
});

export const clipMediaKeyList = (videoId: string): string[] => {
  const keys = clipMediaKeys(videoId);
  return [keys.clip, keys.thumbnail, keys.animated];
};

/**
 * Browsers and shared caches must revalidate every time so revoking clip
 * visibility takes effect immediately. The Worker still checks D1 visibility
 * before consulting its own Cache API entry.
 */
export const CLIP_MEDIA_CACHE_CONTROL = "public, max-age=0, must-revalidate";

const PRIVATE_CLIP_TOKEN_DEFAULT_TTL_SECONDS = 900;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/u;
const encoder = new TextEncoder();

const toBase64Url = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
};

const fromBase64Url = (value: string): Uint8Array | null => {
  if (!BASE64URL_PATTERN.test(value)) {
    return null;
  }
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  try {
    return Uint8Array.from(
      atob(padded),
      (character) => character.codePointAt(0) ?? 0
    );
  } catch {
    return null;
  }
};

const signPrivateClipMessage = async (secret: string, message: string) => {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(message)
  );
  return toBase64Url(new Uint8Array(signature));
};

export interface PrivateClipTokenParams {
  ownerUserId: string;
  ttlSeconds?: number;
  videoId: string;
}

/**
 * Mints a short-lived HMAC token that lets the owning user stream an
 * unpublished R2 clip through the same visibility-checked `/clips` route.
 */
export const signPrivateClipToken = async (
  secret: string,
  params: PrivateClipTokenParams
): Promise<string> => {
  if (!secret) {
    throw new Error("Clip token signing secret is not configured");
  }
  const {
    ownerUserId,
    ttlSeconds = PRIVATE_CLIP_TOKEN_DEFAULT_TTL_SECONDS,
    videoId,
  } = params;
  const ttl = Number.isFinite(ttlSeconds) ? Math.trunc(ttlSeconds) : 0;
  const expiry = Math.floor(Date.now() / 1000) + ttl;
  const signature = await signPrivateClipMessage(
    secret,
    `${videoId}:${ownerUserId}:${expiry}`
  );
  return `${expiry}.${signature}`;
};

export interface VerifyPrivateClipTokenParams {
  ownerUserId: string;
  videoId: string;
}

/**
 * Verifies an owner clip token with `crypto.subtle.verify` (constant-time).
 * Missing, malformed, tampered, bound-to-another-video, and expired tokens
 * are all rejected.
 */
export const verifyPrivateClipToken = async (
  secret: string,
  token: string | undefined,
  params: VerifyPrivateClipTokenParams
): Promise<boolean> => {
  if (!(secret && token)) {
    return false;
  }
  const parts = token.split(".");
  if (parts.length !== 2) {
    return false;
  }
  const [expiryText, signatureText] = parts;
  if (!(expiryText && signatureText)) {
    return false;
  }
  if (
    ![...expiryText].every((character) => character >= "0" && character <= "9")
  ) {
    return false;
  }
  const expiry = Number(expiryText);
  if (
    !Number.isSafeInteger(expiry) ||
    expiry <= Math.floor(Date.now() / 1000)
  ) {
    return false;
  }
  const signature = fromBase64Url(signatureText);
  if (!signature || toBase64Url(signature) !== signatureText) {
    return false;
  }
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { hash: "SHA-256", name: "HMAC" },
      false,
      ["verify"]
    );
    return await crypto.subtle.verify(
      "HMAC",
      key,
      signature,
      encoder.encode(`${params.videoId}:${params.ownerUserId}:${expiry}`)
    );
  } catch {
    return false;
  }
};
