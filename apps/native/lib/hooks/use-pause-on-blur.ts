import { useFocusEffect } from "expo-router";
import { useCallback } from "react";

import { pauseVideoPlayer, type PausablePlayer } from "@/lib/video-player";

export { pauseVideoPlayer, type PausablePlayer };

/**
 * Pause an `expo-video` player whenever its host screen loses focus.
 */
export function usePauseOnBlur(player: PausablePlayer | null | undefined) {
  useFocusEffect(
    useCallback(() => {
      return () => {
        pauseVideoPlayer(player);
      };
    }, [player])
  );
}
