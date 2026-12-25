import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import React, { useMemo } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { authClient } from "@/lib/auth-client";
import { formatCents } from "@/lib/event-wizard";
import {
  useEvent,
  useEventBracket,
  useEventCheckout,
  useEventPlayers,
  useJoinEvent,
  useLeaveEvent,
} from "@/lib/hooks/use-events";

const EVENT_TYPE_LABELS: Record<string, string> = {
  clinic: "Clinic",
  league: "League",
  open_play: "Open Play",
  tournament: "Tournament",
};

const BRACKET_TYPE_LABELS: Record<string, string> = {
  round_robin: "Round Robin",
  single_elimination: "Single Elimination",
};

const formatDateTime = (iso: string | null | undefined) => {
  if (!iso) {
    return "Date to be announced";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "Date to be announced";
  }
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    weekday: "short",
  }).format(date);
};

const parseCourts = (courtLabelsJson: string | null | undefined): string[] => {
  if (!courtLabelsJson) {
    return [];
  }
  try {
    const parsed = JSON.parse(courtLabelsJson) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
};

export default function EventDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const eventId = id ?? "";
  const { data: session } = authClient.useSession();
  const { data: event, error, isLoading, refetch: refetchEvent } = useEvent(eventId);
  const { data: playersData, isLoading: playersLoading, refetch: refetchPlayers } =
    useEventPlayers(eventId);
  const { data: bracketData } = useEventBracket(eventId);
  const joinEvent = useJoinEvent(eventId);
  const leaveEvent = useLeaveEvent(eventId);
  const checkoutEvent = useEventCheckout(eventId);

  const players = playersData?.players ?? [];
  const matches = bracketData?.matches ?? [];

  const viewerRegistration = useMemo(() => {
    const userId = session?.user?.id;
    if (!userId) {
      return null;
    }
    return (
      players.find(
        (row) =>
          row.player.id === userId &&
          (row.registration.status === "registered" ||
            row.registration.status === "checked_in")
      ) ?? null
    );
  }, [players, session?.user?.id]);

  const isRegistered = Boolean(viewerRegistration);

  const bracketStats = useMemo(() => {
    const liveCount = matches.filter((m) => m.match.status === "in_progress").length;
    const completedCount = matches.filter((m) => m.match.status === "completed").length;
    const rounds = new Set(matches.map((m) => m.match.round)).size;
    return {
      completedCount,
      liveCount,
      rounds,
      total: matches.length,
    };
  }, [matches]);

  const handleRegister = async () => {
    if (Platform.OS === "ios") {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }

    if (!session?.user) {
      router.push("/sign-in");
      return;
    }

    const feeCents = event?.entryFeeCents ?? event?.priceCents ?? 0;
    if (feeCents > 0) {
      try {
        const result = await checkoutEvent.mutateAsync();
        await WebBrowser.openAuthSessionAsync(
          result.checkoutUrl,
          `rallycaststv://events/${eventId}`
        );
        await Promise.all([refetchEvent(), refetchPlayers()]);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Could not start checkout.";
        Alert.alert("Checkout unavailable", message);
      }
      return;
    }

    joinEvent.mutate(undefined, {
      onError: (err) => {
        const message =
          err instanceof Error ? err.message : "Try again in a moment.";
        Alert.alert("Registration not completed", message);
      },
      onSuccess: () => {
        void refetchPlayers();
        Alert.alert(
          "Registration confirmed",
          `You are registered for ${event?.name ?? "this event"}.`
        );
      },
    });
  };

  const handleLeave = () => {
    Alert.alert(
      "Cancel registration?",
      "You will lose your spot in this event.",
      [
        { style: "cancel", text: "Keep spot" },
        {
          onPress: () => {
            leaveEvent.mutate(undefined, {
              onError: (err) => {
                const message =
                  err instanceof Error
                    ? err.message
                    : "Could not cancel registration.";
                Alert.alert("Unable to cancel", message);
              },
              onSuccess: () => {
                void refetchPlayers();
              },
            });
          },
          style: "destructive",
          text: "Cancel spot",
        },
      ]
    );
  };

  if (isLoading) {
    return (
      <SafeAreaView
        edges={["bottom"]}
        className="flex-1 items-center justify-center bg-background"
      >
        <ActivityIndicator color="#005c23" />
        <Text className="mt-2 text-sm text-muted">Loading event details...</Text>
      </SafeAreaView>
    );
  }

  if (error || !event) {
    return (
      <SafeAreaView
        edges={["bottom"]}
        className="flex-1 items-center justify-center bg-background p-6"
      >
        <Ionicons name="alert-circle-outline" size={32} color="#9ca3af" />
        <Text className="mt-2 text-base font-bold text-foreground">
          Event unavailable
        </Text>
        <Text className="mt-1 text-center text-xs text-muted">
          {error instanceof Error ? error.message : "We could not load this event."}
        </Text>
        <Pressable
          onPress={() => router.back()}
          className="mt-4 rounded-xl bg-[#005c23] px-4 py-2.5"
        >
          <Text className="text-xs font-bold text-white">Go back</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  const feeCents = event.entryFeeCents ?? event.priceCents ?? 0;
  const activePlayers = players.filter(
    (row) =>
      row.registration.status === "registered" ||
      row.registration.status === "checked_in"
  );
  const registeredCount =
    activePlayers.length > 0 ? activePlayers.length : (event.registeredCount ?? 0);
  const capacity = event.capacity ?? null;
  const spotsLeft =
    capacity !== null ? Math.max(0, capacity - registeredCount) : null;
  const courts = parseCourts(event.courtLabelsJson);
  const typeLabel =
    EVENT_TYPE_LABELS[event.eventType ?? ""] ?? event.eventType ?? "Event";
  const formatLabel =
    BRACKET_TYPE_LABELS[event.bracketType ?? ""] ?? "Single Elimination";

  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 40 }}
      >
        {event.imageUrl ? (
          <View className="relative h-44 w-full bg-surface-secondary">
            <Image
              source={{ uri: event.imageUrl }}
              style={{ height: "100%", width: "100%" }}
              contentFit="cover"
            />
            <View className="absolute bottom-3 left-4 rounded-md bg-[#005c23] px-2.5 py-1">
              <Text className="text-[11px] font-bold text-white">{typeLabel}</Text>
            </View>
          </View>
        ) : null}

        <View className="p-4">
          {!event.imageUrl ? (
            <View className="mb-2 self-start rounded-md bg-[#005c23] px-2.5 py-1">
              <Text className="text-[11px] font-bold text-white">{typeLabel}</Text>
            </View>
          ) : null}

          <Text className="text-2xl font-black tracking-tight text-foreground">
            {event.name}
          </Text>

          {event.hostLabel ? (
            <Text className="mt-1 text-xs font-semibold text-muted">
              Hosted by {event.hostLabel}
            </Text>
          ) : null}

          <View className="mt-3 flex-row items-center gap-2">
            <Ionicons name="calendar-outline" size={16} color="#005c23" />
            <Text className="text-sm font-semibold text-foreground">
              {formatDateTime(event.startsAt)}
            </Text>
          </View>

          {event.location || event.venueName ? (
            <View className="mt-1.5 flex-row items-center gap-2">
              <Ionicons name="location-outline" size={16} color="#9ca3af" />
              <Text className="text-xs text-muted">
                {event.location ?? event.venueName}
              </Text>
            </View>
          ) : null}

          {event.description ? (
            <Text className="mt-3 text-sm leading-relaxed text-muted">
              {event.description}
            </Text>
          ) : null}

          {/* Overview Grid */}
          <View className="my-5 flex-row gap-2.5">
            <View className="flex-1 rounded-2xl border border-border bg-surface p-3.5">
              <Text className="text-xs text-muted">Format</Text>
              <Text className="mt-1 text-sm font-bold text-foreground">
                {formatLabel}
              </Text>
            </View>

            <View className="flex-1 rounded-2xl border border-border bg-surface p-3.5">
              <Text className="text-xs text-muted">Capacity</Text>
              <Text className="mt-1 text-sm font-bold text-foreground">
                {capacity === null
                  ? `${registeredCount} Players`
                  : `${spotsLeft} of ${capacity} left`}
              </Text>
            </View>

            <View className="flex-1 rounded-2xl border border-border bg-surface p-3.5">
              <Text className="text-xs text-muted">Entry Fee</Text>
              <Text className="mt-1 text-sm font-bold text-foreground">
                {feeCents === 0 ? "Free" : formatCents(feeCents)}
              </Text>
            </View>
          </View>

          {/* Register / Cancel Action */}
          {isRegistered ? (
            <View className="gap-2">
              <View className="flex-row items-center justify-center gap-2 rounded-2xl border border-[#005c23] bg-[#005c23]/15 py-3.5">
                <Ionicons name="checkmark-circle" size={18} color="#005c23" />
                <Text className="text-sm font-bold text-foreground">
                  You are registered
                </Text>
              </View>
              {feeCents === 0 ? (
                <Pressable
                  onPress={handleLeave}
                  disabled={leaveEvent.isPending}
                  className="items-center rounded-xl border border-border bg-surface py-2.5 active:opacity-80"
                >
                  <Text className="text-xs font-semibold text-muted">
                    {leaveEvent.isPending ? "Cancelling..." : "Leave event"}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : (
            <Pressable
              onPress={() => {
                void handleRegister();
              }}
              disabled={joinEvent.isPending || checkoutEvent.isPending || playersLoading}
              className="w-full flex-row items-center justify-center gap-2 rounded-2xl bg-[#005c23] py-3.5 active:opacity-90 disabled:opacity-50"
            >
              {joinEvent.isPending || checkoutEvent.isPending ? (
                <ActivityIndicator color="#ffffff" size="small" />
              ) : (
                <Ionicons name="trophy" size={18} color="#ffffff" />
              )}
              <Text className="text-sm font-bold text-white">
                {feeCents > 0
                  ? `Register · ${formatCents(feeCents)}`
                  : "Register for Free"}
              </Text>
            </Pressable>
          )}

          {/* Live Bracket Card */}
          <View className="mt-6 rounded-2xl border border-border bg-surface p-4">
            <View className="flex-row items-center justify-between">
              <Text className="text-sm font-bold text-foreground">
                Tournament Bracket
              </Text>
              <View
                className={`rounded-md px-2 py-0.5 ${
                  bracketStats.liveCount > 0 ? "bg-[#005c23]" : "bg-surface-secondary"
                }`}
              >
                <Text
                  className={`text-[10px] font-bold ${
                    bracketStats.liveCount > 0 ? "text-white" : "text-muted"
                  }`}
                >
                  {bracketStats.liveCount > 0
                    ? `${bracketStats.liveCount} Live`
                    : bracketStats.total > 0
                      ? `${bracketStats.total} Matches`
                      : "Pending Draw"}
                </Text>
              </View>
            </View>

            {bracketStats.total > 0 ? (
              <View className="mt-3 gap-3">
                <Text className="text-xs text-muted">
                  {bracketStats.rounds} round{bracketStats.rounds === 1 ? "" : "s"} ·{" "}
                  {bracketStats.completedCount} of {bracketStats.total} matches completed
                </Text>
                <Pressable
                  onPress={() => router.push(`/events/${eventId}/bracket` as never)}
                  className="flex-row items-center justify-center gap-2 rounded-xl bg-[#005c23] py-3 active:opacity-85"
                >
                  <Ionicons name="git-network-outline" size={16} color="#ffffff" />
                  <Text className="text-xs font-bold text-white">
                    View Live Bracket
                  </Text>
                </Pressable>
              </View>
            ) : (
              <Text className="mt-2 text-xs leading-relaxed text-muted">
                The draw has not been generated yet. Once the organizer seeds the
                bracket, live court assignments and scores will appear here.
              </Text>
            )}
          </View>

          {/* Courts */}
          {courts.length > 0 ? (
            <View className="mt-4 rounded-2xl border border-border bg-surface p-4">
              <Text className="text-sm font-bold text-foreground">Courts</Text>
              <View className="mt-2.5 flex-row flex-wrap gap-2">
                {courts.map((court) => (
                  <View
                    key={court}
                    className="rounded-lg border border-border bg-surface-secondary px-2.5 py-1"
                  >
                    <Text className="text-xs font-medium text-foreground">
                      {court}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          {/* Registered Players */}
          <View className="mt-4 rounded-2xl border border-border bg-surface p-4">
            <View className="flex-row items-center justify-between">
              <Text className="text-sm font-bold text-foreground">
                Registered Players ({registeredCount})
              </Text>
            </View>

            {players.length === 0 ? (
              <Text className="mt-2 text-xs text-muted">
                No players registered yet. Be the first to join.
              </Text>
            ) : (
              <View className="mt-3 gap-2">
                {players.slice(0, 12).map((entry) => (
                  <View
                    key={entry.registration.id}
                    className="flex-row items-center justify-between rounded-xl bg-surface-secondary px-3 py-2"
                  >
                    <View className="flex-row items-center gap-2">
                      {entry.registration.seed ? (
                        <View className="rounded bg-[#005c23] px-1.5 py-0.5">
                          <Text className="text-[10px] font-bold text-white">
                            #{entry.registration.seed}
                          </Text>
                        </View>
                      ) : null}
                      <Text className="text-xs font-semibold text-foreground">
                        {entry.player.name}
                      </Text>
                    </View>
                    <Text className="text-[11px] capitalize text-muted">
                      {entry.registration.status.replaceAll("_", " ")}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
