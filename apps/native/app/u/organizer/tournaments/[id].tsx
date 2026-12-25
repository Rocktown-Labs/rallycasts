import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import {
  type EventBracketMatchItem,
  useAddWalkInPlayer,
  useCallEventCourt,
  useEvent,
  useEventBracket,
  useEventPlayers,
  useGenerateEventBracket,
  useSubmitEventMatchScore,
  useUpdateEventRegistration,
  useUpdateEventStatus,
} from "@/lib/hooks/use-events";

export default function OrganizerMatchDeskScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const eventId = id ?? "";
  const { data: event, isError, isLoading, refetch } = useEvent(eventId);
  const { data: playersData } = useEventPlayers(eventId);
  const { data: bracketData } = useEventBracket(eventId);

  const updateStatus = useUpdateEventStatus(eventId);
  const generateBracket = useGenerateEventBracket(eventId);
  const callCourt = useCallEventCourt(eventId);
  const submitMatchScore = useSubmitEventMatchScore(eventId);
  const addWalkIn = useAddWalkInPlayer(eventId);
  const updateRegistration = useUpdateEventRegistration(eventId);

  const [walkInName, setWalkInName] = useState("");
  const [editingMatchId, setEditingMatchId] = useState<string | null>(null);
  const [p1ScoreText, setP1ScoreText] = useState("");
  const [p2ScoreText, setP2ScoreText] = useState("");
  const [selectedWinnerId, setSelectedWinnerId] = useState<string>("");

  const players = playersData?.players ?? [];
  const matches = bracketData?.matches ?? [];

  const handleGenerateDraw = (force: boolean) => {
    const runGenerate = () => {
      generateBracket.mutate(force, {
        onError: (err) => {
          Alert.alert(
            "Could not generate bracket",
            err instanceof Error ? err.message : "Need at least 2 players."
          );
        },
        onSuccess: (res) => {
          Alert.alert(
            "Bracket ready",
            `Generated ${res.matches.length} match${res.matches.length === 1 ? "" : "es"}.`
          );
        },
      });
    };

    if (force) {
      Alert.alert(
        "Regenerate bracket?",
        "This clears existing matches and recorded scores.",
        [
          { style: "cancel", text: "Keep current" },
          { onPress: runGenerate, style: "destructive", text: "Regenerate" },
        ]
      );
      return;
    }

    runGenerate();
  };

  const handleCallCourt = (matchId: string) => {
    callCourt.mutate(matchId, {
      onError: (err) => {
        Alert.alert(
          "Court call failed",
          err instanceof Error ? err.message : "Try again."
        );
      },
      onSuccess: (res) => {
        Alert.alert("Court called", res.message);
      },
    });
  };

  const startScoreEdit = (item: EventBracketMatchItem) => {
    setEditingMatchId(item.match.id);
    setP1ScoreText(
      item.match.playerOneScore !== null && item.match.playerOneScore !== undefined
        ? String(item.match.playerOneScore)
        : "11"
    );
    setP2ScoreText(
      item.match.playerTwoScore !== null && item.match.playerTwoScore !== undefined
        ? String(item.match.playerTwoScore)
        : "0"
    );
    setSelectedWinnerId(
      item.match.winnerUserId ?? item.match.playerOneUserId ?? ""
    );
  };

  const submitScore = (item: EventBracketMatchItem) => {
    const s1 = Number.parseInt(p1ScoreText, 10);
    const s2 = Number.parseInt(p2ScoreText, 10);
    if (Number.isNaN(s1) || Number.isNaN(s2) || s1 < 0 || s2 < 0) {
      Alert.alert("Invalid score", "Enter non-negative whole numbers.");
      return;
    }
    if (!selectedWinnerId) {
      Alert.alert("Select winner", "Choose the match winner.");
      return;
    }
    submitMatchScore.mutate(
      {
        matchId: item.match.id,
        playerOneScore: s1,
        playerTwoScore: s2,
        winnerUserId: selectedWinnerId,
      },
      {
        onError: (err) => {
          Alert.alert(
            "Score update failed",
            err instanceof Error ? err.message : "Try again."
          );
        },
        onSuccess: () => {
          setEditingMatchId(null);
        },
      }
    );
  };

  const handleAddWalkIn = () => {
    const trimmed = walkInName.trim();
    if (!trimmed) {
      return;
    }
    const payload = trimmed.startsWith("@")
      ? { username: trimmed }
      : { name: trimmed };
    addWalkIn.mutate(payload, {
      onError: (err) => {
        Alert.alert(
          "Walk-in failed",
          err instanceof Error ? err.message : "Could not add player."
        );
      },
      onSuccess: () => {
        setWalkInName("");
      },
    });
  };

  if (isError || (!isLoading && !event)) {
    return (
      <SafeAreaView
        edges={["bottom"]}
        className="flex-1 items-center justify-center bg-background p-6"
      >
        <Text className="text-base font-bold text-foreground">
          Could not load event
        </Text>
        <Pressable
          onPress={() => {
            void refetch();
          }}
          className="mt-4 rounded-xl bg-[#005c23] px-4 py-2.5"
        >
          <Text className="text-xs font-bold text-white">Retry</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  if (isLoading || !event) {
    return (
      <SafeAreaView
        edges={["bottom"]}
        className="flex-1 items-center justify-center bg-background"
      >
        <ActivityIndicator color="#005c23" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
      >
        <View className="mb-4 rounded-2xl border border-border bg-surface p-4">
          <View className="flex-row items-center justify-between">
            <Text className="flex-1 pr-2 text-lg font-black text-foreground">
              {event.name}
            </Text>
            <View className="rounded-md bg-[#005c23] px-2 py-0.5">
              <Text className="text-[10px] font-bold uppercase text-white">
                {event.status}
              </Text>
            </View>
          </View>

          <View className="mt-3 flex-row flex-wrap gap-2">
            <Pressable
              onPress={() => router.push(`/events/${eventId}/bracket` as never)}
              className="flex-row items-center gap-1.5 rounded-xl bg-[#005c23] px-3.5 py-2"
            >
              <Ionicons name="git-network-outline" size={14} color="#ffffff" />
              <Text className="text-xs font-bold text-white">
                View Bracket
              </Text>
            </Pressable>

            {event.status === "draft" ? (
              <Pressable
                onPress={() => updateStatus.mutate("published")}
                disabled={updateStatus.isPending}
                className="rounded-xl border border-[#005c23] bg-surface px-3.5 py-2"
              >
                <Text className="text-xs font-bold text-foreground">
                  Publish
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={() => handleGenerateDraw(matches.length > 0)}
              disabled={generateBracket.isPending}
              className="rounded-xl border border-border bg-surface-secondary px-3.5 py-2"
            >
              <Text className="text-xs font-bold text-foreground">
                {matches.length > 0 ? "Regenerate Draw" : "Generate Draw"}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Matches Desk */}
        <Text className="mb-2 text-xs font-bold uppercase tracking-wider text-muted">
          Match Desk ({matches.length})
        </Text>

        {matches.length === 0 ? (
          <View className="mb-5 rounded-2xl border border-border bg-surface p-4">
            <Text className="text-xs text-muted">
              No matches yet. Check in at least 2 players and tap Generate Draw.
            </Text>
          </View>
        ) : (
          <View className="mb-6 gap-3">
            {matches.map((item) => {
              const isEditing = editingMatchId === item.match.id;
              return (
                <View
                  key={item.match.id}
                  className="rounded-2xl border border-border bg-surface p-3.5"
                >
                  <View className="flex-row items-center justify-between">
                    <Text className="text-[11px] font-semibold text-muted">
                      Round {item.match.round} ·{" "}
                      {item.match.courtLabel ?? "Court TBD"}
                    </Text>
                    <Text className="text-[11px] font-bold uppercase text-muted">
                      {item.match.status}
                    </Text>
                  </View>

                  <Text className="mt-1.5 text-sm font-bold text-foreground">
                    {item.playerOne?.name ?? "TBD"} vs{" "}
                    {item.playerTwo?.name ?? "TBD"}
                  </Text>

                  {item.match.status === "completed" ? (
                    <Text className="mt-1 text-xs font-semibold text-foreground">
                      Score: {item.match.playerOneScore ?? 0} –{" "}
                      {item.match.playerTwoScore ?? 0} · Winner:{" "}
                      {item.winner?.name ?? "Recorded"}
                    </Text>
                  ) : null}

                  <View className="mt-3 flex-row gap-2">
                    <Pressable
                      onPress={() => handleCallCourt(item.match.id)}
                      disabled={callCourt.isPending}
                      className="rounded-xl border border-border bg-surface-secondary px-3 py-2"
                    >
                      <Text className="text-xs font-bold text-foreground">
                        Call Court
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => startScoreEdit(item)}
                      className="rounded-xl bg-[#005c23] px-3 py-2"
                    >
                      <Text className="text-xs font-bold text-white">
                        Report Score
                      </Text>
                    </Pressable>
                  </View>

                  {isEditing ? (
                    <View className="mt-3 gap-2.5 border-t border-border pt-3">
                      <View className="flex-row gap-2">
                        <View className="flex-1">
                          <Text className="mb-1 text-[11px] text-muted">
                            {item.playerOne?.name ?? "Player 1"}
                          </Text>
                          <TextInput
                            value={p1ScoreText}
                            onChangeText={setP1ScoreText}
                            keyboardType="number-pad"
                            className="rounded-xl border border-border bg-surface-secondary px-3 py-2 text-sm font-bold text-foreground"
                          />
                        </View>
                        <View className="flex-1">
                          <Text className="mb-1 text-[11px] text-muted">
                            {item.playerTwo?.name ?? "Player 2"}
                          </Text>
                          <TextInput
                            value={p2ScoreText}
                            onChangeText={setP2ScoreText}
                            keyboardType="number-pad"
                            className="rounded-xl border border-border bg-surface-secondary px-3 py-2 text-sm font-bold text-foreground"
                          />
                        </View>
                      </View>

                      <View className="flex-row gap-2">
                        {[item.playerOne, item.playerTwo]
                          .filter((p): p is NonNullable<typeof p> => Boolean(p))
                          .map((player) => {
                            const active = selectedWinnerId === player.id;
                            return (
                              <Pressable
                                key={player.id}
                                onPress={() => setSelectedWinnerId(player.id)}
                                className={`flex-1 rounded-xl border px-3 py-2 ${
                                  active
                                    ? "border-[#005c23] bg-[#005c23]"
                                    : "border-border bg-surface-secondary"
                                }`}
                              >
                                <Text
                                  numberOfLines={1}
                                  className={`text-center text-xs font-bold ${
                                    active ? "text-white" : "text-foreground"
                                  }`}
                                >
                                  Winner: {player.name}
                                </Text>
                              </Pressable>
                            );
                          })}
                      </View>

                      <View className="flex-row gap-2">
                        <Pressable
                          onPress={() => submitScore(item)}
                          disabled={submitMatchScore.isPending}
                          className="flex-1 items-center rounded-xl bg-[#005c23] py-2.5"
                        >
                          <Text className="text-xs font-bold text-white">
                            Save Score
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => setEditingMatchId(null)}
                          className="items-center rounded-xl border border-border bg-surface-secondary px-4 py-2.5"
                        >
                          <Text className="text-xs font-bold text-muted">
                            Cancel
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        )}

        {/* Registrations & Walk-ins */}
        <Text className="mb-2 text-xs font-bold uppercase tracking-wider text-muted">
          Registrations ({players.length})
        </Text>

        <View className="mb-3 flex-row gap-2">
          <TextInput
            value={walkInName}
            onChangeText={setWalkInName}
            placeholder="Walk-in name or @username"
            placeholderTextColor="#6b7280"
            className="flex-1 rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm text-foreground"
          />
          <Pressable
            onPress={handleAddWalkIn}
            disabled={addWalkIn.isPending}
            className="items-center justify-center rounded-xl bg-[#005c23] px-4"
          >
            <Text className="text-xs font-bold text-white">Add</Text>
          </Pressable>
        </View>

        <View className="gap-2">
          {players.map((entry) => {
            const isCheckedIn = entry.registration.status === "checked_in";
            const canCheckIn =
              entry.registration.status === "registered" || isCheckedIn;
            return (
              <View
                key={entry.registration.id}
                className="flex-row items-center justify-between rounded-xl border border-border bg-surface px-3.5 py-2.5"
              >
                <View className="flex-1 pr-2">
                  <Text className="text-xs font-bold text-foreground">
                    {entry.player.name}
                  </Text>
                  <Text className="text-[11px] capitalize text-muted">
                    {entry.registration.status.replaceAll("_", " ")}
                  </Text>
                </View>
                {canCheckIn ? (
                  <Pressable
                    onPress={() =>
                      updateRegistration.mutate({
                        registrationId: entry.registration.id,
                        status: isCheckedIn ? "registered" : "checked_in",
                      })
                    }
                    className={`rounded-lg px-3 py-1.5 ${
                      isCheckedIn ? "bg-[#005c23]" : "bg-surface-secondary"
                    }`}
                  >
                    <Text
                      className={`text-[11px] font-bold ${
                        isCheckedIn ? "text-white" : "text-foreground"
                      }`}
                    >
                      {isCheckedIn ? "Checked In" : "Check In"}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
