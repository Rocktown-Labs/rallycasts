import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Location from "expo-location";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";

import { localDayKey, roundCoordinate } from "@/lib/active-mode";
import { fetchWithSessionCookies } from "@/lib/api-client";
import {
  arrivalAlertKey,
  parkRegions,
  shouldRewatch,
  WATCH_SEARCH_MILES,
  type WatchablePark,
} from "@/lib/geofence-regions";
import { leagueApiBase } from "@/lib/league-wave5-api";

/**
 * Background park geofences. The OS watches the closest parks and wakes the
 * app when the player walks in or out, even with the app closed. Arriving
 * counts the player at the park (and checks them in to their event), the
 * same as opening the app there, and shows one quiet alert a day per park.
 * Needs "Always" location; without it Active Mode keeps working in the
 * foreground only.
 */
export const PARK_GEOFENCE_TASK = "rallycasts-park-geofence";

const CENTER_KEY = "active-mode:watch-center";
const ALWAYS_ASKED_KEY = "active-mode:always-asked";
const NAMES_KEY = "active-mode:watch-names";

interface GeofenceTaskData {
  eventType: Location.GeofencingEventType;
  region: Location.LocationRegion;
}

const reportPosition = async (point: { lat: number; lng: number }) => {
  const url = new URL(`${leagueApiBase()}/api/v1/active-mode`);
  url.searchParams.set("lat", String(roundCoordinate(point.lat)));
  url.searchParams.set("lng", String(roundCoordinate(point.lng)));
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (tz) {
    url.searchParams.set("tz", tz);
  }
  await fetchWithSessionCookies(url.toString());
};

const alertArrival = async (parkId: string) => {
  const key = arrivalAlertKey(parkId, localDayKey(new Date()));
  if (await AsyncStorage.getItem(key)) {
    return;
  }
  await AsyncStorage.setItem(key, "1");
  const names = JSON.parse(
    (await AsyncStorage.getItem(NAMES_KEY)) ?? "{}"
  ) as Record<string, string>;
  await Notifications.scheduleNotificationAsync({
    content: {
      body: "Active Mode is ready: players here, challenges and what's on.",
      data: { href: `/venues/${parkId}` },
      title: names[parkId] ? `You're at ${names[parkId]}` : "You're at the park",
    },
    trigger: null,
  });
};

const handleGeofence = async ({ eventType, region }: GeofenceTaskData) => {
  if (eventType === Location.GeofencingEventType.Enter) {
    await reportPosition({ lat: region.latitude, lng: region.longitude });
    await alertArrival(region.identifier ?? "");
    return;
  }
  // Leaving: report where the player is now so the server lets them go.
  const last = await Location.getLastKnownPositionAsync();
  if (last) {
    await reportPosition({
      lat: last.coords.latitude,
      lng: last.coords.longitude,
    });
  }
};

// Must run at startup, outside React, so the OS can wake the task.
TaskManager.defineTask<GeofenceTaskData>(
  PARK_GEOFENCE_TASK,
  async ({ data, error }) => {
    if (error || !data?.region) {
      return;
    }
    await handleGeofence(data).catch(() => undefined);
  }
);

/**
 * Ask once for "Always" location, and only when the player is at a park, so
 * the prompt has a reason. Before that we only use access already given.
 */
const ensureBackgroundPermission = async (ask: boolean) => {
  const current = await Location.getBackgroundPermissionsAsync();
  if (current.granted) {
    return true;
  }
  if (
    !ask ||
    !current.canAskAgain ||
    (await AsyncStorage.getItem(ALWAYS_ASKED_KEY)) === "1"
  ) {
    return false;
  }
  await AsyncStorage.setItem(ALWAYS_ASKED_KEY, "1");
  return (await Location.requestBackgroundPermissionsAsync()).granted;
};

/**
 * Watch the parks near this spot. Cheap to call often: it only re-picks
 * after the player moves a few kilometers.
 */
export const watchNearbyParks = async (
  point: { lat: number; lng: number },
  atPark: boolean
) => {
  if (!(await TaskManager.isAvailableAsync())) {
    return;
  }
  if (!(await ensureBackgroundPermission(atPark))) {
    return;
  }
  const center = { latitude: point.lat, longitude: point.lng };
  const stored = await AsyncStorage.getItem(CENTER_KEY);
  const running = await Location.hasStartedGeofencingAsync(
    PARK_GEOFENCE_TASK
  ).catch(() => false);
  if (running && !shouldRewatch(stored ? JSON.parse(stored) : null, center)) {
    return;
  }

  const url = new URL(`${leagueApiBase()}/api/v1/venues`);
  url.searchParams.set("lat", String(point.lat));
  url.searchParams.set("lng", String(point.lng));
  url.searchParams.set("radius", String(WATCH_SEARCH_MILES));
  const response = await fetchWithSessionCookies(url.toString());
  if (!response.ok) {
    return;
  }
  const { venues } = (await response.json()) as { venues: WatchablePark[] };
  const regions = parkRegions(venues, center);
  if (regions.length === 0) {
    return;
  }
  await AsyncStorage.setItem(
    NAMES_KEY,
    JSON.stringify(
      Object.fromEntries(venues.map((venue) => [venue.id, venue.name ?? ""]))
    )
  );
  await Location.startGeofencingAsync(PARK_GEOFENCE_TASK, regions);
  await AsyncStorage.setItem(CENTER_KEY, JSON.stringify(center));
};

/** Stop watching parks (on sign-out). */
export const stopWatchingParks = async () => {
  if (await Location.hasStartedGeofencingAsync(PARK_GEOFENCE_TASK).catch(() => false)) {
    await Location.stopGeofencingAsync(PARK_GEOFENCE_TASK);
  }
  await AsyncStorage.removeItem(CENTER_KEY);
};
