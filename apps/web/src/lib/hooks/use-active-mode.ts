import { env } from "@rallycaststv/env/web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";

import {
  hiddenStorageKey,
  isHiddenToday,
  localDayKey,
  roundCoordinate,
} from "@/lib/active-mode";
import type { ActiveModeResponse } from "@/lib/active-mode";
import { authClient } from "@/lib/auth-client";
import { useLocationConsent } from "@/lib/hooks/use-location-consent";

/**
 * Web Active Mode follows the existing location opt-in: it only reads the
 * browser location after the player turned on location sharing, and never
 * opens a browser prompt on its own.
 */
const LOCATION_REFRESH_MS = 2 * 60_000;

export const activeModeKeys = {
  all: ["active-mode"] as const,
  at: (lat: number, lng: number) => ["active-mode", lat, lng] as const,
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

  const query = useQuery({
    enabled: signedIn && coords !== null,
    queryFn: async () => {
      const url = new URL(apiUrl("/active-mode"));
      url.searchParams.set("lat", String(coords?.lat));
      url.searchParams.set("lng", String(coords?.lng));
      return readJson<ActiveModeResponse>(
        await fetch(url, { credentials: "include" })
      );
    },
    queryKey: activeModeKeys.at(coords?.lat ?? 0, coords?.lng ?? 0),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });

  const venueId = query.data?.venue?.id ?? null;
  const [hidden, setHidden] = useState(false);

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

  const checkIn = useMutation({
    mutationFn: (id: string) =>
      postJson(`/venues/${encodeURIComponent(id)}/check-in`),
    onSettled: invalidate,
  });

  const checkOut = useMutation({
    mutationFn: (id: string) =>
      postJson(`/venues/${encodeURIComponent(id)}/check-out`),
    onSettled: invalidate,
  });

  const challenge = useMutation({
    mutationFn: (input: {
      challengedUserId: string;
      minutesFromNow: number;
      venueId: string;
      venueLabel: string;
    }) =>
      postJson("/challenges", {
        challengedUserId: input.challengedUserId,
        matchMode: "singles",
        scheduledAt: new Date(
          Date.now() + input.minutesFromNow * 60_000
        ).toISOString(),
        venueId: input.venueId,
        venueLabel: input.venueLabel,
      }),
  });

  return {
    challenge,
    checkIn,
    checkOut,
    data: query.data,
    hidden,
    hideForToday,
  };
};
