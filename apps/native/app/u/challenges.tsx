import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "@/components/safe-area-view";

import { ScreenHeader } from "@/components/header";
import { formatMoney } from "@/lib/active-mode";
import { authClient } from "@/lib/auth-client";
import {
  challengeActions,
  challengePlace,
  challengeStatusLabel,
  challengeTitle,
  challengeWhen,
  isIncomingChallenge,
  storedResult,
  type ChallengeResult,
  type ChallengeRow,
} from "@/lib/challenges";
import { useMyChallenges, useReportChallengeResult, useRespondToChallenge } from "@/lib/hooks";

function ActionButton({
  label,
  onPress,
  primary = false,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      className={`flex-1 items-center rounded-lg py-2.5 active:opacity-90 ${
        primary ? "bg-[#005c23]" : "border border-border/60"
      }`}
    >
      <Text className={`text-sm font-bold ${primary ? "text-white" : "text-foreground"}`}>
        {label}
      </Text>
    </Pressable>
  );
}

function ChallengeCard({ row, userId }: { row: ChallengeRow; userId?: string | null }) {
  const respond = useRespondToChallenge();
  const report = useReportChallengeResult();
  const { challenge } = row;
  const incoming = isIncomingChallenge(challenge, userId);
  const actions = challengeActions(challenge, userId);
  const busy = respond.isPending || report.isPending;

  const onError = (error: unknown) =>
    Alert.alert("Could not update", error instanceof Error ? error.message : "Try again.");

  const send = (response: "accepted" | "cancelled" | "declined") =>
    respond.mutate({ id: challenge.id, response }, { onError });

  const saveResult = (mine: ChallengeResult) =>
    Alert.alert(
      "Save this result?",
      mine === "draw" ? "Draw" : mine === "won" ? "You won" : "You lost",
      [
        { style: "cancel", text: "Back" },
        {
          onPress: () =>
            report.mutate(
              { id: challenge.id, result: storedResult(mine, incoming) },
              { onError }
            ),
          text: "Save",
        },
      ]
    );

  return (
    <View className="mb-3 rounded-xl border border-border/60 bg-surface p-4">
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <View className="flex-row items-center gap-1.5">
            <Ionicons name={incoming ? "arrow-down-circle-outline" : "arrow-up-circle-outline"} size={16} color="#10b981" />
            <Text className="text-sm font-bold text-foreground">{challengeTitle(challenge)}</Text>
          </View>
          <Text className="mt-1 text-xs text-muted">{incoming ? "Sent to you" : "You sent it"}</Text>
          <Text className="mt-1 text-xs text-muted">{challengePlace(row)}</Text>
          <Text className="mt-0.5 text-xs text-muted">{challengeWhen(challenge)}</Text>
          {challenge.isCasted ? (
            <Text className="mt-1 text-[11px] font-semibold text-emerald-400">
              Caster requested
              {challenge.casterTipCents ? ` · ${formatMoney(challenge.casterTipCents)} tip` : ""}
            </Text>
          ) : null}
        </View>
        <View className="rounded-full bg-[#005c23]/20 px-2.5 py-1">
          <Text className="text-[11px] font-bold text-emerald-400">
            {challengeStatusLabel(challenge, userId)}
          </Text>
        </View>
      </View>

      {challenge.message ? (
        <Text className="mt-3 rounded-lg border border-border/60 bg-background p-3 text-sm text-foreground">
          “{challenge.message}”
        </Text>
      ) : null}

      {busy ? <ActivityIndicator className="mt-3" color="#10b981" /> : null}

      {!busy && (actions.canAccept || actions.canDecline) ? (
        <View className="mt-3 flex-row gap-2">
          <ActionButton primary label="Accept" onPress={() => send("accepted")} />
          <ActionButton label="Decline" onPress={() => send("declined")} />
        </View>
      ) : null}

      {!busy && actions.canCancel ? (
        <View className="mt-3 flex-row">
          <ActionButton label="Cancel challenge" onPress={() => send("cancelled")} />
        </View>
      ) : null}

      {!busy && actions.canReport ? (
        <View className="mt-3">
          <Text className="mb-2 text-xs font-semibold text-muted">Report result</Text>
          <View className="flex-row gap-2">
            <ActionButton primary label="I won" onPress={() => saveResult("won")} />
            <ActionButton label="I lost" onPress={() => saveResult("lost")} />
            <ActionButton label="Draw" onPress={() => saveResult("draw")} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** Challenges you sent and got, the phone version of /u/challenges. */
export default function ChallengesScreen() {
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const userId = session?.user?.id;
  const { data: rows = [], error, isLoading, isRefetching, refetch } = useMyChallenges(
    Boolean(userId)
  );

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-background">
      <ScreenHeader showBack title="Challenges" subtitle="Matches you sent and got" />
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        refreshControl={
          <RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor="#10b981" />
        }
      >
        {!userId ? (
          <Text className="text-sm text-muted">Sign in to see your challenges.</Text>
        ) : isLoading ? (
          <ActivityIndicator color="#10b981" />
        ) : error ? (
          <Text className="text-sm text-muted">Could not load challenges. Pull to retry.</Text>
        ) : rows.length === 0 ? (
          <View className="rounded-xl border border-border/60 bg-surface p-5">
            <Text className="text-sm font-bold text-foreground">No challenges yet</Text>
            <Text className="mt-1 text-xs text-muted">
              Find a player at your park and challenge them to a match.
            </Text>
            <Pressable
              onPress={() => router.push("/players" as never)}
              className="mt-4 items-center rounded-lg bg-[#005c23] py-2.5 active:opacity-90"
            >
              <Text className="text-sm font-bold text-white">Find players</Text>
            </Pressable>
          </View>
        ) : (
          rows.map((row) => <ChallengeCard key={row.challenge.id} row={row} userId={userId} />)
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
