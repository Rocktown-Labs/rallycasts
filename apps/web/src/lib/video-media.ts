/**
 * Playback helpers shared by watch pages, feed cards and Studio.
 *
 * Public clips move off Mux onto R2 once they are published. After that,
 * `muxPlaybackId` is null and the server sends `playbackUrl` (an `.mp4`)
 * and `previewUrl` (an `animated.webp`) instead. Long matches and live
 * streams stay on Mux.
 */

export interface VideoMediaFields {
  muxPlaybackId?: string | null;
  playbackUrl?: string | null;
  previewUrl?: string | null;
}

export type VideoPlayback =
  | { kind: "mux"; playbackId: string }
  | { kind: "r2"; url: string };

const present = (value: string | null | undefined): value is string =>
  typeof value === "string" && value.trim().length > 0;

/** Prefer the R2 clip file, else the Mux playback id, else nothing. */
export const resolveVideoPlayback = (
  video: VideoMediaFields | null | undefined
): VideoPlayback | null => {
  if (!video) {
    return null;
  }
  if (present(video.playbackUrl)) {
    return { kind: "r2", url: video.playbackUrl };
  }
  if (present(video.muxPlaybackId)) {
    return { kind: "mux", playbackId: video.muxPlaybackId };
  }
  return null;
};

/** True for direct clip files (`/clips/<id>/clip.mp4`), false for Mux HLS. */
export const isR2ClipUrl = (url: string | null | undefined): url is string => {
  if (!present(url)) {
    return false;
  }
  let path = url;
  try {
    path = new URL(url, "https://rallycasts.invalid").pathname;
  } catch {
    // Fall back to the raw string.
  }
  return path.includes("/clips/") || path.toLowerCase().endsWith(".mp4");
};

export const muxAnimatedPreviewUrl = (muxPlaybackId: string) =>
  `https://image.mux.com/${encodeURIComponent(muxPlaybackId)}/animated.webp?width=640&fps=12`;

/** Hover preview: the R2 copy first, then Mux's animated WebP. */
export const resolveHoverPreviewUrl = (
  video: VideoMediaFields | null | undefined
): string | null => {
  if (!video) {
    return null;
  }
  if (present(video.previewUrl)) {
    return video.previewUrl;
  }
  if (present(video.muxPlaybackId)) {
    return muxAnimatedPreviewUrl(video.muxPlaybackId);
  }
  return null;
};

export const hasPlayableVideo = (
  video: VideoMediaFields | null | undefined
): boolean => resolveVideoPlayback(video) !== null;
