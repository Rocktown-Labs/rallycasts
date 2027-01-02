export interface PausablePlayer {
  pause: () => void;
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
