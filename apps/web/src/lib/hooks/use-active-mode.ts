import { env } from "@rallycaststv/env/web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";

import {
  hiddenStorageKey,
  isHiddenToday,
  localDayKey,
  roundCoordinate,
} from "@/lib/active-mode";
import type {
  ActiveModeCasterJob,
  ActiveModeResponse,
  CasterPackage,
  MatchMode,
} from "@/lib/active-mode";
import { authClient } from "@/lib/auth-client";
import { useLocationConsent } from "@/lib/hooks/use-location-consent";

/**
 * Web Active Mode follows the existing location opt-in: it only reads the
 * browser location after the player turned on location sharing, and never
 * opens a browser prompt on its own. Each read is the geofence: inside a
 * park the server counts the player as here (and checks them in to their
 * event), outside every park it takes them off.
 */
const LOCATION_REFRESH_MS = 2 * 60_000;

export const activeModeKeys = {
  all: ["active-mode"] as const,
  at: (lat: number, lng: number, ghost: boolean) =>
    ["active-mode", lat, lng, ghost] as const,
};

interface Coordinates {
  lat: number;
  lng: number;
}

const apiUrl = (path: string) =>
  `${env.VITE_SERVER_URL.replace(/\/+$/u, "")}/api/v1${path}`;

const readJson = async <T>(response: Response): Promise<T> => {
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: string;
      message?: string;
    } | null;
    throw new Error(
      body?.message ?? body?.error ?? `Request failed (${response.status})`
    );
  }
  return (await response.json()) as T;
};

const postJson = async (path: string, body?: unknown) => {
  const response = await fetch(apiUrl(path), {
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "include",
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  return readJson<unknown>(response);
};

const permissionGranted = async () => {
  try {
    const status = await navigator.permissions?.query({ name: "geolocation" });
    return status ? status.state === "granted" : true;
  } catch {
    return true;
  }
};

const useBrowserLocation = (enabled: boolean) => {
  const [coords, setCoords] = useState<Coordinates | null>(null);

  useEffect(() => {
    if (
      !enabled ||
      typeof window === "undefined" ||
      !("geolocation" in navigator)
    ) {
      return;
    }
    let cancelled = false;
    const read = async () => {
      if (
        document.visibilityState !== "visible" ||
        !(await permissionGranted())
      ) {
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (position) => {
          if (cancelled) {
            return;
          }
          const next = {
            lat: roundCoordinate(position.coords.latitude),
            lng: roundCoordinate(position.coords.longitude),
          };
          setCoords((prev) =>
            prev && prev.lat === next.lat && prev.lng === next.lng ? prev : next
          );
        },
        undefined,
        { enableHighAccuracy: false, maximumAge: 60_000, timeout: 10_000 }
      );
    };
    void read();
    const timer = window.setInterval(() => void read(), LOCATION_REFRESH_MS);
    const onVisible = () => void read();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled]);

  return coords;
};

export const useActiveMode = () => {
  const { data: session } = authClient.useSession();
  const { hasConsent } = useLocationConsent();
  const signedIn = Boolean(session?.user);
  const coords = useBrowserLocation(signedIn && hasConsent);
  const queryClient = useQueryClient();
  const [hidden, setHidden] = useState(false);

  const query = useQuery({
    enabled: signedIn && coords !== null,
    // Keep the last answer while the key changes (a new spot or hiding),
    // so the bar doesn't blink and "hidden" doesn't reset mid-fetch.
    placeholderData: (previous) => previous,
    queryFn: async () => {
      const url = new URL(apiUrl("/active-mode"));
      url.searchParams.set("lat", String(coords?.lat));
      url.searchParams.set("lng", String(coords?.lng));
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz) {
        url.searchParams.set("tz", tz);
      }
      if (hidden) {
        // Hidden for today: not counted at the park either.
        url.searchParams.set("ghost", "1");
      }
      return readJson<ActiveModeResponse>(
        await fetch(url, { credentials: "include" })
      );
    },
    queryKey: activeModeKeys.at(coords?.lat ?? 0, coords?.lng ?? 0, hidden),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });

  const venueId = query.data?.venue?.id ?? null;

  useEffect(() => {
    if (!venueId) {
      setHidden(false);
      return;
    }
    try {
      setHidden(
        isHiddenToday(
          window.localStorage.getItem(hiddenStorageKey(venueId)),
          new Date()
        )
      );
    } catch {
      setHidden(false);
    }
  }, [venueId]);

  const hideForToday = useCallback(() => {
    if (!venueId) {
      return;
    }
    setHidden(true);
    try {
      window.localStorage.setItem(
        hiddenStorageKey(venueId),
        localDayKey(new Date())
      );
    } catch {
      // Hidden for this page view only when storage is blocked.
    }
  }, [venueId]);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: activeModeKeys.all });

  const challenge = useMutation({
    mutationFn: (input: {
      challengedUserId: string;
      matchMode?: MatchMode;
      minutesFromNow: number;
      venueId: string;
      venueLabel: string;
    }) =>
      postJson("/challenges", {
        challengedUserId: input.challengedUserId,
        matchMode: input.matchMode ?? "singles",
        scheduledAt: new Date(
          Date.now() + input.minutesFromNow * 60_000
        ).toISOString(),
        venueId: input.venueId,
        venueLabel: input.venueLabel,
      }),
  });

  const here = () => {
    if (!coords) {
      throw new Error("We can't see your location yet.");
    }
    return coords;
  };

  /** Report or confirm a match score; the opponent confirms the same score. */
  const reportScore = useMutation({
    mutationFn: (input: {
      eventId: string;
      matchId: string;
      score: {
        playerOneScore: number;
        playerTwoScore: number;
        winnerUserId: string;
      };
    }) =>
      postJson(
        `/events/${encodeURIComponent(input.eventId)}/matches/${encodeURIComponent(input.matchId)}/scores`,
        input.score
      ),
    onSettled: invalidate,
  });

  /** "Looking for a game": shows the player by name to others for 45 min. */
  const setLooking = useMutation({
    mutationFn: (input: { matchMode: MatchMode; on: boolean }) =>
      postJson("/active-mode/looking", {
        ...here(),
        matchMode: input.matchMode,
        on: input.on,
        venueId,
      }),
    onSettled: invalidate,
  });

  const requestCaster = useMutation({
    mutationFn: (input: {
      eventId?: string;
      hours?: number;
      matchId?: string;
      package: CasterPackage;
    }) =>
      postJson("/active-mode/caster-requests", {
        ...here(),
        ...input,
        venueId,
      }) as Promise<{ job: ActiveModeCasterJob; nearbyCount: number }>,
    onSettled: invalidate,
  });

  /** Stripe Checkout for the request. Returns the page to open. */
  const payCaster = useMutation({
    mutationFn: async (jobId: string) =>
      (
        (await postJson(
          `/stripe/casting-jobs/${encodeURIComponent(jobId)}/pay`
        )) as { url?: string }
      ).url ?? null,
  });

  return {
    challenge,
    data: query.data,
    hidden,
    hideForToday,
    payCaster,
    reportScore,
    requestCaster,
    setLooking,
  };
};
