import { Stack, useRouter } from "expo-router";
import React, { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { EmptyNote, Pill, PrimaryButton } from "@/components/leagues/ops-ui";
import { authClient } from "@/lib/auth-client";
import {
  type PlayerMatchupItem,
  useMyMatchups,
} from "@/lib/hooks/use-league-operations";
import {
  type Wave5MatchupFields,
  buildMatchDetailPath,
} from "@/lib/league-wave5";
import {
  formatDueCountdown,
  formatSessionWhen,
  sideDisplay,
} from "@/lib/league-ops";

const matchMetaText = (match: PlayerMatchupItem) => {
  if (match.games.length > 0) {
    return `Score: ${match.games.map((g) => `${g.a}–${g.b}`).join(", ")}`;
  }
  if (match.scheduledFor) {
    return `Scheduled: ${formatSessionWhen(match.scheduledFor, null)}`;
  }
  return "Tap to schedule, post score, or attach video";
};

export default function MyMatchesScreen() {
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const [filter, setFilter] = useState<"done" | "open">("open");

  const matchupsQuery = useMyMatchups(filter, Boolean(session?.user));
  const matchups = matchupsQuery.data?.matchups ?? [];

  if (!session?.user) {
    return (
      <SafeAreaView
        edges={["bottom"]}
        className="flex-1 items-center justify-center bg-background px-6"
      >
        <Stack.Screen options={{ title: "My Matches" }} />
        <Text className="mb-3 text-center text-sm text-muted">
          Sign in to view your upcoming and completed league matches.
        </Text>
        <PrimaryButton
          label="Sign in"
          onPress={() => router.push("/sign-in")}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <Stack.Screen options={{ title: "My Matches" }} />
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        showsVerticalScrollIndicator={false}
      >
        <View className="mb-4 flex-row gap-2">
          <Pill
            active={filter === "open"}
            label="Open"
            onPress={() => setFilter("open")}
          />
          <Pill
            active={filter === "done"}
            label="Done"
            onPress={() => setFilter("done")}
          />
        </View>

        {matchupsQuery.isLoading ? (
          <View className="py-12">
            <ActivityIndicator color="#005c23" />
          </View>
        ) : matchups.length === 0 ? (
          <EmptyNote>
            {filter === "open"
              ? "No open league matches right now."
              : "No completed league matches yet."}
          </EmptyNote>
        ) : (
          matchups.map((match) => {
            const sideALabel = sideDisplay(match.sideA, "Side A");
            const sideBLabel = sideDisplay(match.sideB, "Side B");
            const dueLabel =
              filter === "open" ? formatDueCountdown(match.dueAt) : null;
            const metaLine = matchMetaText(match);

            return (
              <Pressable
                key={match.id}
                accessibilityRole="button"
                onPress={() =>
                  router.push(
                    buildMatchDetailPath(
                      match.leagueId,
                      match.id,
                      (match as Partial<Wave5MatchupFields>).joinCode
                    ) as never
                  )
                }
                className="mb-3 rounded-2xl border border-border bg-surface p-4 active:opacity-90"
              >
                <View className="flex-row items-center justify-between gap-2">
                  <Text
                    numberOfLines={1}
                    className="flex-1 text-xs font-bold text-emerald-400"
                  >
                    {match.leagueName} · Week {match.weekNumber}
                  </Text>
                  {dueLabel ? (
                    <View className="rounded bg-[#005c23] px-2 py-0.5">
                      <Text className="text-[10px] font-bold text-white">
                        {dueLabel}
                      </Text>
                    </View>
                  ) : (
                    <View className="rounded border border-border px-2 py-0.5">
                      <Text className="text-[10px] font-semibold capitalize text-foreground">
                        {match.status.replace("_", " ")}
                      </Text>
                    </View>
                  )}
                </View>

                <Text className="mt-2 text-sm font-bold text-foreground">
                  {sideALabel} vs {sideBLabel}
                </Text>

                <Text className="mt-1 text-xs text-muted">{metaLine}</Text>
              </Pressable>
            );
          })
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
