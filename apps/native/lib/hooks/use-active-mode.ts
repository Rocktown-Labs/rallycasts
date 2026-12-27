import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import * as Location from "expo-location";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import {
  hiddenStorageKey,
  isHiddenToday,
  localDayKey,
  roundCoordinate,
  type ActiveModeCasterJob,
  type ActiveModeResponse,
  type CasterPackage,
  type MatchMode,
} from "@/lib/active-mode";
import { readApiJson } from "@/lib/api";
import {
  stopWatchingParks,
  watchNearbyParks,
} from "@/lib/background-geofence";
import { fetchWithSessionCookies } from "@/lib/api-client";
import { authClient } from "@/lib/auth-client";
import { leagueApiBase } from "@/lib/league-wave5-api";

/**
 * Active Mode reads location in the foreground ("While Using the App"). We check
 * when the tabs open, when the app returns to the foreground and every two
 * minutes while it stays open. We ask for permission once and never nag.
 * Each read is the geofence: inside a park the server counts the player as
 * here (and checks them in to their event), outside every park it takes
 * them off. There is no check-in button. With "Always" access the OS also
 * wakes the app at nearby parks (see background-geofence.ts).
 */
const LOCATION_REFRESH_MS = 2 * 60_000;
const ASKED_KEY = "active-mode:location-asked";

export const activeModeKeys = {
  all: ["active-mode"] as const,
  at: (lat: number, lng: number, ghost: boolean) =>
    ["active-mode", lat, lng, ghost] as const,
};

interface Coordinates {
  lat: number;
  lng: number;
}

const readPosition = async (): Promise<Coordinates | null> => {
  try {
    const position =
      (await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      })) ?? (await Location.getLastKnownPositionAsync());
    if (!position) {
      return null;
    }
    return {
      lat: roundCoordinate(position.coords.latitude),
      lng: roundCoordinate(position.coords.longitude),
    };
  } catch {
    const last = await Location.getLastKnownPositionAsync().catch(() => null);
    return last
      ? {
          lat: roundCoordinate(last.coords.latitude),
          lng: roundCoordinate(last.coords.longitude),
        }
      : null;
  }
};

const ensurePermission = async () => {
  const current = await Location.getForegroundPermissionsAsync();
  if (current.granted) {
    return true;
  }
  if (!current.canAskAgain) {
    return false;
  }
  if ((await AsyncStorage.getItem(ASKED_KEY)) === "1") {
    return false;
  }
  await AsyncStorage.setItem(ASKED_KEY, "1");
  const requested = await Location.requestForegroundPermissionsAsync();
  return requested.granted;
};

const useForegroundLocation = (enabled: boolean) => {
  const [coords, setCoords] = useState<Coordinates | null>(null);
  const permitted = useRef<boolean | null>(null);

  const refresh = useCallback(async () => {
    if (!enabled) {
      return;
    }
    if (permitted.current === null) {
      permitted.current = await ensurePermission().catch(() => false);
    }
    if (!permitted.current) {
      return;
    }
    const next = await readPosition();
    if (next) {
      setCoords((prev) =>
        prev && prev.lat === next.lat && prev.lng === next.lng ? prev : next
      );
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    void refresh();
    const timer = setInterval(() => {
      if (AppState.currentState === "active") {
        void refresh();
      }
    }, LOCATION_REFRESH_MS);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        // The user may have granted access in Settings meanwhile.
        permitted.current = null;
        void refresh();
      }
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [enabled, refresh]);

  return coords;
};

const postJson = (url: string, body?: unknown) =>
  readApiJson(
    fetchWithSessionCookies(url, {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { "content-type": "application/json" },
      method: "POST",
    })
  );

export const useActiveMode = () => {
  const { data: session, isPending } = authClient.useSession();
  const signedIn = Boolean(session?.user);
  const coords = useForegroundLocation(signedIn);
  const queryClient = useQueryClient();

  const [hidden, setHidden] = useState(false);

  const query = useQuery({
    enabled: signedIn && coords !== null,
    // Keep the last answer while the key changes (a new spot or hiding),
    // so the bar doesn't blink and "hidden" doesn't reset mid-fetch.
    placeholderData: (previous) => previous,
    queryKey: activeModeKeys.at(coords?.lat ?? 0, coords?.lng ?? 0, hidden),
    queryFn: () => {
      const url = new URL(`${leagueApiBase()}/api/v1/active-mode`);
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
      return readApiJson<ActiveModeResponse>(
        fetchWithSessionCookies(url.toString())
      );
    },
    refetchInterval: 60_000,
    staleTime: 30_000,
  });

  const venueId = query.data?.venue?.id ?? null;
  const signedOut = !(isPending || signedIn);

  // Background geofences: the OS wakes the app at nearby parks.
  useEffect(() => {
    if (coords) {
      void watchNearbyParks(coords, venueId !== null).catch(() => undefined);
    }
  }, [coords, venueId]);

  useEffect(() => {
    if (signedOut) {
      void stopWatchingParks().catch(() => undefined);
    }
  }, [signedOut]);

  useEffect(() => {
    let cancelled = false;
    if (!venueId) {
      setHidden(false);
      return;
    }
    void AsyncStorage.getItem(hiddenStorageKey(venueId)).then((stored) => {
      if (!cancelled) {
        setHidden(isHiddenToday(stored, new Date()));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [venueId]);

  const hideForToday = useCallback(async () => {
    if (!venueId) {
      return;
    }
    setHidden(true);
    await AsyncStorage.setItem(hiddenStorageKey(venueId), localDayKey(new Date()));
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
      postJson(`${leagueApiBase()}/api/v1/challenges`, {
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
        `${leagueApiBase()}/api/v1/events/${encodeURIComponent(input.eventId)}/matches/${encodeURIComponent(input.matchId)}/scores`,
        input.score
      ),
    onSettled: invalidate,
  });

  /** "Looking for a game": shows the player by name to others for 45 min. */
  const setLooking = useMutation({
    mutationFn: (input: { matchMode: MatchMode; on: boolean }) =>
      postJson(`${leagueApiBase()}/api/v1/active-mode/looking`, {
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
      postJson(`${leagueApiBase()}/api/v1/active-mode/caster-requests`, {
        ...here(),
        ...input,
        venueId,
      }) as Promise<{ job: ActiveModeCasterJob; nearbyCount: number }>,
    onSettled: invalidate,
  });

  /** Stripe Checkout for the request. Returns the page to open. */
  const payCaster = useMutation({
    mutationFn: async (jobId: string) =>
      ((await postJson(
        `${leagueApiBase()}/api/v1/stripe/casting-jobs/${encodeURIComponent(jobId)}/pay`
      )) as { url?: string }).url ?? null,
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
    viewerId: session?.user?.id ?? null,
  };
};
