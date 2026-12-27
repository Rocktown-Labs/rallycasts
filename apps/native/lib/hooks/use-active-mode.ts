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
  type ActiveModeResponse,
} from "@/lib/active-mode";
import { readApiJson } from "@/lib/api";
import { fetchWithSessionCookies } from "@/lib/api-client";
import { authClient } from "@/lib/auth-client";
import { leagueApiBase } from "@/lib/league-wave5-api";

/**
 * Active Mode uses foreground location only ("While Using the App"). We check
 * when the tabs open, when the app returns to the foreground and every two
 * minutes while it stays open. We ask for permission once and never nag.
 */
const LOCATION_REFRESH_MS = 2 * 60_000;
const ASKED_KEY = "active-mode:location-asked";

export const activeModeKeys = {
  at: (lat: number, lng: number) => ["active-mode", lat, lng] as const,
  all: ["active-mode"] as const,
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

const venueUrl = (venueId: string, action: "check-in" | "check-out") =>
  `${leagueApiBase()}/api/v1/venues/${encodeURIComponent(venueId)}/${action}`;

const postJson = (url: string, body?: unknown) =>
  readApiJson(
    fetchWithSessionCookies(url, {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { "content-type": "application/json" },
      method: "POST",
    })
  );

export const useActiveMode = () => {
  const { data: session } = authClient.useSession();
  const signedIn = Boolean(session?.user);
  const coords = useForegroundLocation(signedIn);
  const queryClient = useQueryClient();

  const query = useQuery({
    enabled: signedIn && coords !== null,
    queryKey: activeModeKeys.at(coords?.lat ?? 0, coords?.lng ?? 0),
    queryFn: () => {
      const url = new URL(`${leagueApiBase()}/api/v1/active-mode`);
      url.searchParams.set("lat", String(coords?.lat));
      url.searchParams.set("lng", String(coords?.lng));
      return readApiJson<ActiveModeResponse>(
        fetchWithSessionCookies(url.toString())
      );
    },
    refetchInterval: 60_000,
    staleTime: 30_000,
  });

  const venueId = query.data?.venue?.id ?? null;
  const [hidden, setHidden] = useState(false);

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

  const checkIn = useMutation({
    mutationFn: (id: string) => postJson(venueUrl(id, "check-in")),
    onSettled: invalidate,
  });

  const checkOut = useMutation({
    mutationFn: (id: string) => postJson(venueUrl(id, "check-out")),
    onSettled: invalidate,
  });

  const challenge = useMutation({
    mutationFn: (input: {
      challengedUserId: string;
      minutesFromNow: number;
      venueId: string;
      venueLabel: string;
    }) =>
      postJson(`${leagueApiBase()}/api/v1/challenges`, {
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
    viewerId: session?.user?.id ?? null,
  };
};
