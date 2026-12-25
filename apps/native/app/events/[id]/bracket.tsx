import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import {
  type EventBracketMatchItem,
  useEvent,
  useEventBracket,
} from "@/lib/hooks/use-events";

const STATUS_LABELS: Record<string, string> = {
  cancelled: "Cancelled",
  completed: "Final",
  in_progress: "Live",
  scheduled: "Scheduled",
};

function roundTitle(
  round: number,
  totalRounds: number,
  bracketType: string | null | undefined
): string {
  if (bracketType === "round_robin") {
    return `Round ${round}`;
  }
  const remaining = totalRounds - round;
  if (remaining === 0) {
    return "Final";
  }
  if (remaining === 1) {
    return "Semifinals";
  }
  if (remaining === 2) {
    return "Quarterfinals";
  }
  return `Round ${round}`;
}

function PlayerRow({
  isWinner,
  name,
  score,
}: {
  isWinner: boolean;
  name: string;
  score: number | null | undefined;
}) {
  return (
    <View
      className={`flex-row items-center justify-between rounded-xl px-3 py-2.5 ${
        isWinner ? "bg-[#005c23]" : "bg-surface-secondary"
      }`}
    >
      <View className="flex-1 flex-row items-center gap-2 pr-2">
        {isWinner ? (
          <Ionicons name="checkmark-circle" size={14} color="#ffffff" />
        ) : null}
        <Text
          numberOfLines={1}
          className={`text-xs font-bold ${
            isWinner ? "text-white" : "text-foreground"
          }`}
        >
          {name}
        </Text>
      </View>
      <Text
        className={`text-sm font-black tabular-nums ${
          isWinner ? "text-white" : "text-muted"
        }`}
      >
        {score !== null && score !== undefined ? String(score) : "—"}
      </Text>
    </View>
  );
}

export default function EventBracketScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const eventId = id ?? "";
  const { data: event } = useEvent(eventId);
  const { data, error, isLoading, isRefetching, refetch } =
    useEventBracket(eventId);
  const [selectedRound, setSelectedRound] = useState<number | "all">("all");

  const matches = data?.matches ?? [];

  const rounds = useMemo(() => {
    const grouped = new Map<number, EventBracketMatchItem[]>();
    for (const item of matches) {
      const list = grouped.get(item.match.round) ?? [];
      list.push(item);
      grouped.set(item.match.round, list);
    }
    return [...grouped.entries()].sort((a, b) => a[0] - b[0]);
  }, [matches]);

  const totalRounds = rounds.length > 0 ? (rounds.at(-1)?.[0] ?? 1) : 1;

  const visibleRounds = useMemo(() => {
    if (selectedRound === "all") {
      return rounds;
    }
    return rounds.filter(([roundNum]) => roundNum === selectedRound);
  }, [rounds, selectedRound]);

  if (isLoading) {
    return (
      <SafeAreaView
        edges={["bottom"]}
        className="flex-1 items-center justify-center bg-background"
      >
        <ActivityIndicator color="#005c23" />
        <Text className="mt-2 text-sm text-muted">Loading bracket...</Text>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <ScrollView
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => {
              void refetch();
            }}
            tintColor="#005c23"
          />
        }
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      >
        <View className="mb-4">
          <Text className="text-xl font-black text-foreground">
            {event?.name ?? "Tournament Bracket"}
          </Text>
          <Text className="mt-1 text-xs text-muted">
            {event?.bracketType === "round_robin"
              ? "Round Robin"
              : "Single Elimination"}{" "}
            · {matches.length} match{matches.length === 1 ? "" : "es"}
          </Text>
        </View>

        {error ? (
          <View className="rounded-2xl border border-border bg-surface p-5">
            <Text className="text-sm font-bold text-foreground">
              Unable to load bracket
            </Text>
            <Text className="mt-1 text-xs text-muted">
              {error instanceof Error ? error.message : "Try refreshing."}
            </Text>
          </View>
        ) : matches.length === 0 ? (
          <View className="items-center rounded-2xl border border-border bg-surface p-6">
            <Ionicons name="git-network-outline" size={28} color="#9ca3af" />
            <Text className="mt-2 text-sm font-bold text-foreground">
              No matches scheduled yet
            </Text>
            <Text className="mt-1 text-center text-xs text-muted">
              Matches will appear here as soon as the organizer generates the
              draw.
            </Text>
            <Pressable
              onPress={() => router.back()}
              className="mt-4 rounded-xl bg-[#005c23] px-4 py-2"
            >
              <Text className="text-xs font-bold text-white">
                Back to event
              </Text>
            </Pressable>
          </View>
        ) : (
          <>
            {/* Round Filter Pills */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              className="mb-4"
              contentContainerStyle={{ gap: 8 }}
            >
              <Pressable
                onPress={() => setSelectedRound("all")}
                className={`rounded-full border px-3.5 py-1.5 ${
                  selectedRound === "all"
                    ? "border-[#005c23] bg-[#005c23]"
                    : "border-border bg-surface"
                }`}
              >
                <Text
                  className={`text-xs font-bold ${
                    selectedRound === "all" ? "text-white" : "text-foreground"
                  }`}
                >
                  All Rounds
                </Text>
              </Pressable>

              {rounds.map(([roundNum]) => {
                const active = selectedRound === roundNum;
                return (
                  <Pressable
                    key={roundNum}
                    onPress={() => setSelectedRound(roundNum)}
                    className={`rounded-full border px-3.5 py-1.5 ${
                      active
                        ? "border-[#005c23] bg-[#005c23]"
                        : "border-border bg-surface"
                    }`}
                  >
                    <Text
                      className={`text-xs font-bold ${
                        active ? "text-white" : "text-foreground"
                      }`}
                    >
                      {roundTitle(roundNum, totalRounds, event?.bracketType)}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* Matches by Round */}
            <View className="gap-5">
              {visibleRounds.map(([roundNum, roundMatches]) => (
                <View key={roundNum} className="gap-2.5">
                  <Text className="text-xs font-bold uppercase tracking-wider text-muted">
                    {roundTitle(roundNum, totalRounds, event?.bracketType)}
                  </Text>

                  {roundMatches.map((item) => {
                    const p1Winner =
                      Boolean(item.match.winnerUserId) &&
                      item.match.winnerUserId === item.match.playerOneUserId;
                    const p2Winner =
                      Boolean(item.match.winnerUserId) &&
                      item.match.winnerUserId === item.match.playerTwoUserId;
                    const isLive = item.match.status === "in_progress";

                    return (
                      <View
                        key={item.match.id}
                        className={`gap-2 rounded-2xl border p-3.5 ${
                          isLive
                            ? "border-[#005c23] bg-surface"
                            : "border-border bg-surface"
                        }`}
                      >
                        <View className="flex-row items-center justify-between">
                          <Text className="text-[11px] font-semibold text-muted">
                            {item.match.courtLabel ?? "Court TBD"}
                          </Text>
                          <View
                            className={`rounded-md px-2 py-0.5 ${
                              isLive ? "bg-[#005c23]" : "bg-surface-secondary"
                            }`}
                          >
                            <Text
                              className={`text-[10px] font-bold ${
                                isLive ? "text-white" : "text-muted"
                              }`}
                            >
                              {STATUS_LABELS[item.match.status] ?? item.match.status}
                            </Text>
                          </View>
                        </View>

                        <PlayerRow
                          isWinner={p1Winner}
                          name={item.playerOne?.name ?? "TBD / Bye"}
                          score={item.match.playerOneScore}
                        />
                        <PlayerRow
                          isWinner={p2Winner}
                          name={item.playerTwo?.name ?? "TBD / Bye"}
                          score={item.match.playerTwoScore}
                        />
                      </View>
                    );
                  })}
                </View>
              ))}
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
