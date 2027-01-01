import { useSyncExternalStore } from "react";

export const PRODUCTION_ORIGIN = "https://rallycasts.com";

const subscribe = () => () => {
  // The origin never changes during a page's life.
};

/**
 * Current site origin for share links. Uses the production origin during
 * SSR and hydration, then the real origin (preview, localhost) on the
 * client, so hydration never mismatches.
 */
export const useSiteOrigin = () =>
  useSyncExternalStore(
    subscribe,
    () => window.location.origin,
    () => PRODUCTION_ORIGIN
  );
