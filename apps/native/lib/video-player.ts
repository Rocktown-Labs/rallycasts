export interface PausablePlayer {
  pause: () => void;
}

export interface PlayableNativeVideo {
  muxPlaybackId?: string | null;
  playbackUrl?: string | null;
}

/**
 * Resolve the native playback URL for a video or clip:
 * prefers direct R2 `.mp4` (`playbackUrl`) when present, else falls back
 * to Mux HLS (`muxPlaybackId` with optional signed playback token).
 */
export function resolveNativePlaybackUrl(
  video: PlayableNativeVideo | null | undefined,
  token?: string | null
): string {
  const r2Url = video?.playbackUrl?.trim();
  if (r2Url) {
    return r2Url;
  }
  const muxId = video?.muxPlaybackId?.trim();
  if (!muxId) {
    return "";
  }
  return `https://stream.mux.com/${encodeURIComponent(muxId)}.m3u8${
    token ? `?token=${encodeURIComponent(token)}` : ""
  }`;
}

/**
 * Pause an `expo-video` player safely (e.g. when navigating away from a screen
 * that remains mounted in the Expo Router stack).
 */
export function pauseVideoPlayer(player: PausablePlayer | null | undefined) {
  if (!player) {
    return;
  }
  try {
    player.pause();
  } catch {
    // Player may already be released on unmount.
  }
}
