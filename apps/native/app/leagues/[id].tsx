import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import * as Linking from "expo-linking";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  Share,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { authClient } from "@/lib/auth-client";
import {
  useAutonomousLeagueMatchups,
  useLeagueCheckout,
  useLeaveLeague,
  useSkipWeek,
} from "@/lib/hooks/use-league-operations";
import { useJoinLeague, usePublicLeague } from "@/lib/hooks/use-leagues";
import {
  type Wave5MatchupFields,
  type Wave5ViewerFields,
  type Wave5WeekFields,
  buildCheckoutReturnTo,
  buildMatchDetailPath,
  isStaffedLeague,
  paymentStatusLabel,
  showPayAndJoin,
} from "@/lib/league-wave5";
import { buildCalendarUrl } from "@/lib/league-wave5-api";
import {
  buildLeagueShareUrl,
  formatEntryFee,
  formatLeagueRhythm,
  leagueCapacityCopy,
  leagueFormatLabels,
  leagueStatusLabel,
} from "@/lib/league-labels";
import {
  formatSessionWhen,
  leagueOpsErrorMessage,
  sessionStatusLabel,
  sideDisplay,
} from "@/lib/league-ops";

export default function PublicLeagueDetailScreen() {
  const router = useRouter();
  const { id, code } = useLocalSearchParams<{ code?: string; id: string }>();
  const leagueId = id ?? "";
  const inviteCode = typeof code === "string" ? code : undefined;

  const { data: session } = authClient.useSession();
  const { data, error, isLoading, refetch } = usePublicLeague(leagueId, inviteCode);
  const effectiveJoinCode = data?.joinCode ?? inviteCode ?? "";
  const matchCode = effectiveJoinCode || null;
  const viewerPaymentStatus =
    (data?.viewer as Partial<Wave5ViewerFields> | undefined)?.paymentStatus ??
    null;
  const joinLeague = useJoinLeague(leagueId, effectiveJoinCode);
  const leagueCheckout = useLeagueCheckout(leagueId);
  const leaveLeague = useLeaveLeague(leagueId);
  const skipWeek = useSkipWeek(leagueId);
  const isAutonomous = data?.league.operationMode === "autonomous";
  const autonomousMatchups = useAutonomousLeagueMatchups(
    isAutonomous ? leagueId : "",
    inviteCode
  );

  const [joinMode, setJoinMode] = useState<"partner" | "solo">("solo");
  const [partnerUsername, setPartnerUsername] = useState("");
  const [joinMessage, setJoinMessage] = useState<string | null>(null);
  const [skippedWeeks, setSkippedWeeks] = useState<Record<number, boolean>>({});

  if (isLoading) {
    return (
      <SafeAreaView
        edges={["bottom"]}
        className="flex-1 items-center justify-center bg-background"
      >
        <ActivityIndicator color="#005c23" />
        <Text className="mt-3 text-xs text-muted">Loading league...</Text>
      </SafeAreaView>
    );
  }

  if (error || !data?.league) {
    return (
      <SafeAreaView
        edges={["bottom"]}
        className="flex-1 items-center justify-center bg-background px-6"
      >
        <Ionicons name="alert-circle-outline" size={36} className="text-muted" />
        <Text className="mt-3 text-base font-bold text-foreground">
          League not found
        </Text>
        <Text className="mt-1 text-center text-xs text-muted">
          This league may be private or no longer accepting players. If you have
          an invite link, open it directly.
        </Text>
        <Pressable
          onPress={() => router.back()}
          className="mt-4 rounded-xl bg-[#005c23] px-5 py-2.5"
        >
          <Text className="text-xs font-bold text-white">Go Back</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  const { league, organization, standings, upcomingSessions, viewer } = data;
  const formatKey = league.sessionFormat ?? "social_rotate";
  const formatLabel = leagueFormatLabels[formatKey] ?? "League";
  const capacity = leagueCapacityCopy({
    matchupType: league.matchupType,
    sessionFormat: league.sessionFormat,
  });
  const rhythm = formatLeagueRhythm(league.dayOfWeek, league.startTime);
  const supportsPartnerJoin =
    league.matchupType === "team" ||
    league.sessionFormat === "fixed_shuffle" ||
    league.sessionFormat === "pool_play";

  const handleShare = async () => {
    try {
      const shareUrl = buildLeagueShareUrl(league.id, effectiveJoinCode);
      await Share.share({
        message: `Join ${league.name} on RallyCasts: ${shareUrl}`,
        url: shareUrl,
      });
    } catch {
      Alert.alert("Share failed", "Could not open the share sheet.");
    }
  };

  const handleJoin = () => {
    if (!session?.user) {
      router.push("/sign-in");
      return;
    }
    if (!effectiveJoinCode) {
      Alert.alert(
        "Invite link required",
        "Ask the club organizer for the join link to register."
      );
      return;
    }
    if (joinMode === "partner" && partnerUsername.trim().length === 0) {
      Alert.alert(
        "Partner required",
        "Enter your doubles partner's username or switch to Solo join."
      );
      return;
    }

    if (Platform.OS === "ios") {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }

    joinLeague.mutate(
      joinMode === "partner"
        ? { partnerUsername: partnerUsername.trim().replace(/^@/u, "") }
        : {},
      {
        onError: (err) => {
          Alert.alert(
            "Could not join",
            err instanceof Error ? err.message : "Please try again."
          );
        },
        onSuccess: async (res) => {
          if (res.checkoutRequired) {
            try {
              const returnTo = buildCheckoutReturnTo(leagueId, matchCode);
              const checkout = await leagueCheckout.mutateAsync(returnTo);
              await WebBrowser.openAuthSessionAsync(
                checkout.checkoutUrl,
                returnTo
              );
              await refetch();
            } catch (err) {
              Alert.alert(
                "Checkout unavailable",
                leagueOpsErrorMessage(err, "Could not start Stripe checkout.")
              );
            }
            return;
          }
          setJoinMessage(
            res.alreadyOnRoster
              ? "You are already on the roster."
              : res.member.teamName
                ? `Joined with team ${res.member.teamName}!`
                : "You're in! Your roster spot is confirmed."
          );
        },
      }
    );
  };

  const handleLeave = () => {
    Alert.alert(
      "Leave this league?",
      league.entryFeeCents > 0
        ? "Your entry fee will be refunded automatically."
        : "Your roster spot will be released.",
      [
        { style: "cancel", text: "Stay" },
        {
          onPress: () => {
            leaveLeague.mutate(undefined, {
              onError: (err) =>
                Alert.alert(
                  "Could not leave",
                  leagueOpsErrorMessage(err, "Please try again.")
                ),
              onSuccess: (res) => {
                setJoinMessage(null);
                Alert.alert(
                  "Left league",
                  res.refunded
                    ? "You left the league and your refund has been issued."
                    : "You left the league."
                );
              },
            });
          },
          style: "destructive",
          text: "Leave league",
        },
      ]
    );
  };

  const handleOpenMap = () => {
    const query = encodeURIComponent(league.locationLabel);
    Linking.openURL(`https://maps.google.com/?q=${query}`).catch(() =>
      Alert.alert("Could not open map", "No maps app is available.")
    );
  };

  const handleAddToCalendar = () => {
    Linking.openURL(buildCalendarUrl(leagueId, matchCode)).catch(() =>
      Alert.alert("Could not open calendar", "Please try again.")
    );
  };

  let joinLabel = "Sign in to Join";
  if (session?.user) {
    joinLabel = showPayAndJoin(viewerPaymentStatus, league.entryFeeCents)
      ? `Pay ${formatEntryFee(league.entryFeeCents)} & Join`
      : "Join Now";
  }
  const paidLabel = paymentStatusLabel(viewerPaymentStatus);

  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      >
        <View className="flex-row flex-wrap items-center justify-between gap-2">
          <View className="flex-row flex-wrap items-center gap-1.5">
            {organization?.isOfficial ? (
              <View className="rounded-md bg-[#005c23] px-2.5 py-1">
                <Text className="text-[11px] font-bold text-white">
                  Official
                </Text>
              </View>
            ) : null}
            <View className="rounded-md bg-[#005c23] px-2.5 py-1">
              <Text className="text-[11px] font-bold text-white">
                {formatLabel}
              </Text>
            </View>
            <View className="rounded-md border border-border bg-surface px-2.5 py-1">
              <Text className="text-[11px] font-semibold text-foreground">
                {leagueStatusLabel(league.status)}
              </Text>
            </View>
          </View>

          <Pressable
            onPress={() => void handleShare()}
            className="flex-row items-center gap-1 rounded-lg border border-border bg-surface px-2.5 py-1.5"
          >
            <Ionicons name="share-outline" size={14} className="text-foreground" />
            <Text className="text-xs font-semibold text-foreground">Share</Text>
          </Pressable>
        </View>

        <Text className="mt-3 text-2xl font-black tracking-tight text-foreground">
          {league.name}
        </Text>

        {organization ? (
          <Text className="mt-1 text-xs font-semibold text-muted">
            Hosted by {organization.name}
          </Text>
        ) : null}

        {league.description ? (
          <Text className="mt-2.5 text-sm leading-relaxed text-muted">
            {league.description}
          </Text>
        ) : null}

        <View className="mt-4 gap-2 rounded-2xl border border-border bg-surface p-4">
          {rhythm ? (
            <View className="flex-row items-center gap-2">
              <Ionicons name="calendar-outline" size={15} color="#10b981" />
              <Text className="text-xs font-semibold text-foreground">
                {rhythm}
              </Text>
            </View>
          ) : null}
          <Pressable
            accessibilityRole="link"
            onPress={handleOpenMap}
            className="flex-row items-center gap-2"
          >
            <Ionicons name="location-outline" size={15} color="#10b981" />
            <Text className="text-xs font-semibold text-emerald-400">
              {league.locationLabel} · Open map
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="link"
            onPress={handleAddToCalendar}
            className="flex-row items-center gap-2"
          >
            <Ionicons name="download-outline" size={15} color="#10b981" />
            <Text className="text-xs font-semibold text-emerald-400">
              Add to calendar (.ics)
            </Text>
          </Pressable>
          {isStaffedLeague(league.operationMode) ? (
            <View className="flex-row items-center gap-2">
              <Ionicons name="people-outline" size={15} color="#10b981" />
              <Text className="text-xs font-semibold text-foreground">
                Plays on Game Day
              </Text>
            </View>
          ) : null}
        </View>

        {/* Stats strip */}
        <View className="my-4 flex-row gap-2.5">
          <View className="flex-1 rounded-2xl border border-border bg-surface p-3.5">
            <Text className="text-xs text-muted">Capacity</Text>
            <Text className="mt-1 text-sm font-bold text-foreground">
              {league.currentUnits}/{league.maxUnits} {capacity.plural}
            </Text>
          </View>
          <View className="flex-1 rounded-2xl border border-border bg-surface p-3.5">
            <Text className="text-xs text-muted">Entry Fee</Text>
            <Text className="mt-1 text-sm font-bold text-foreground">
              {formatEntryFee(league.entryFeeCents)}
            </Text>
          </View>
          <View className="flex-1 rounded-2xl border border-border bg-surface p-3.5">
            <Text className="text-xs text-muted">Scoring</Text>
            <Text className="mt-1 text-sm font-bold text-foreground">
              To {league.pointTarget} · Bo{league.bestOf}
            </Text>
          </View>
        </View>

        {/* Self-serve join card */}
        <View className="mb-5 rounded-2xl border border-border bg-surface p-4">
          {viewer.onRoster || joinMessage ? (
            <View className="gap-3">
              <View className="flex-row items-center gap-2">
                <Ionicons name="checkmark-circle" size={18} color="#10b981" />
                <Text className="text-sm font-bold text-emerald-400">
                  {joinMessage ?? "You are registered in this league."}
                </Text>
              </View>
              {isAutonomous && league.status === "recruiting" ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={leaveLeague.isPending}
                  onPress={handleLeave}
                  className="items-center rounded-xl border border-red-500/40 bg-red-500/10 py-2.5"
                >
                  <Text className="text-xs font-bold text-red-400">
                    {leaveLeague.isPending ? "Leaving..." : "Leave league"}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : data.canJoin ? (
            <View className="gap-3">
              <Text className="text-sm font-bold text-foreground">
                Join this {league.containerType}
              </Text>
              {paidLabel ? (
                <Text className="text-xs font-semibold text-emerald-400">
                  {paidLabel} for your spot
                </Text>
              ) : null}
              {league.entryFeeCents > 0 ? (
                <Text className="text-xs text-muted">
                  Entry fee: {formatEntryFee(league.entryFeeCents)}. Refundable
                  only before the league starts.
                </Text>
              ) : null}

              {supportsPartnerJoin ? (
                <View className="flex-row gap-2">
                  <Pressable
                    onPress={() => setJoinMode("solo")}
                    className={`flex-1 items-center rounded-xl border py-2 ${
                      joinMode === "solo"
                        ? "border-[#005c23] bg-[#005c23]"
                        : "border-border bg-background"
                    }`}
                  >
                    <Text
                      className={`text-xs font-bold ${
                        joinMode === "solo" ? "text-white" : "text-foreground"
                      }`}
                    >
                      Solo
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setJoinMode("partner")}
                    className={`flex-1 items-center rounded-xl border py-2 ${
                      joinMode === "partner"
                        ? "border-[#005c23] bg-[#005c23]"
                        : "border-border bg-background"
                    }`}
                  >
                    <Text
                      className={`text-xs font-bold ${
                        joinMode === "partner" ? "text-white" : "text-foreground"
                      }`}
                    >
                      With Doubles Partner
                    </Text>
                  </Pressable>
                </View>
              ) : null}

              {joinMode === "partner" && supportsPartnerJoin ? (
                <TextInput
                  value={partnerUsername}
                  onChangeText={setPartnerUsername}
                  autoCapitalize="none"
                  placeholder="Partner's @username"
                  placeholderTextColor="#71717a"
                  className="rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground"
                />
              ) : null}

              <Pressable
                onPress={handleJoin}
                disabled={joinLeague.isPending || leagueCheckout.isPending}
                className="flex-row items-center justify-center gap-2 rounded-xl bg-[#005c23] py-3.5 active:opacity-90"
              >
                {joinLeague.isPending || leagueCheckout.isPending ? (
                  <ActivityIndicator color="#ffffff" size="small" />
                ) : (
                  <Ionicons name="person-add-outline" size={16} color="#ffffff" />
                )}
                <Text className="text-sm font-bold text-white">
                  {joinLabel}
                </Text>
              </Pressable>
            </View>
          ) : (
            <Text className="text-xs text-muted">
              Registration is currently closed or this {league.containerType} is
              full.
            </Text>
          )}
        </View>

        {/* Upcoming Sessions */}
        <View className="mb-5 rounded-2xl border border-border bg-surface p-4">
          <Text className="mb-2.5 text-sm font-bold text-foreground">
            Upcoming Sessions
          </Text>
          {upcomingSessions.length === 0 ? (
            <Text className="text-xs text-muted">
              No sessions scheduled yet.
            </Text>
          ) : (
            <View className="gap-2">
              {upcomingSessions.map((sess) => (
                <View
                  key={sess.id}
                  className="flex-row items-center justify-between rounded-xl border border-border/60 bg-background px-3 py-2.5"
                >
                  <View>
                    <Text className="text-xs font-bold text-foreground">
                      {sess.title || `Session ${sess.sessionNumber}`}
                    </Text>
                    <Text className="text-[11px] text-muted">
                      {formatSessionWhen(sess.scheduledAt, league.timeZone)}
                    </Text>
                  </View>
                  <Text className="text-[11px] font-semibold text-muted capitalize">
                    {sess.status.replace("_", " ")}
                  </Text>
                </View>
              ))}
            </View>
          )}
        </View>

        {/* Autonomous Weeks & Matchups */}
        {isAutonomous && (autonomousMatchups.data?.weeks?.length ?? 0) > 0 ? (
          <View className="mb-5 rounded-2xl border border-border bg-surface p-4">
            <Text className="mb-2.5 text-sm font-bold text-foreground">
              Weekly Matchups
            </Text>
            <View className="gap-3">
              {(autonomousMatchups.data?.weeks ?? []).map((wk) => {
                const isSkipped =
                  Boolean(skippedWeeks[wk.weekNumber]) ||
                  (wk as Partial<Wave5WeekFields>).viewerSkipped === true;
                return (
                  <View
                    key={`week-${wk.weekNumber}`}
                    className="rounded-xl border border-border/60 bg-background p-3"
                  >
                    <View className="mb-2 flex-row items-center justify-between">
                      <Text className="text-xs font-bold text-foreground">
                        Week {wk.weekNumber}
                        {wk.status ? ` · ${sessionStatusLabel(wk.status)}` : ""}
                      </Text>
                      {viewer.onRoster &&
                      (wk.status === "active" || wk.status === "check_in") ? (
                        <Pressable
                          accessibilityRole="button"
                          disabled={skipWeek.isPending}
                          onPress={() =>
                            skipWeek.mutate(
                              { undo: isSkipped, weekNumber: wk.weekNumber },
                              {
                                onError: (err) =>
                                  Alert.alert(
                                    "Could not update",
                                    leagueOpsErrorMessage(err)
                                  ),
                                onSuccess: (res) =>
                                  setSkippedWeeks((prev) => ({
                                    ...prev,
                                    [wk.weekNumber]: res.skipped,
                                  })),
                              }
                            )
                          }
                          className="rounded-lg border border-border bg-surface px-2.5 py-1"
                        >
                          <Text className="text-[11px] font-semibold text-foreground">
                            {isSkipped ? "Undo skip" : "Skip this week"}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                    {wk.matchups.map((m) => {
                      const sA = sideDisplay(m.sideA, "Side A");
                      const sB = sideDisplay(m.sideB, "Side B");
                      return (
                        <Pressable
                          key={m.id}
                          onPress={() =>
                            router.push(
                              buildMatchDetailPath(
                                leagueId,
                                m.id,
                                (m as Partial<Wave5MatchupFields>).joinCode ??
                                  matchCode
                              ) as never
                            )
                          }
                          className="mt-1.5 flex-row items-center justify-between rounded-lg border border-border/40 bg-surface px-2.5 py-2"
                        >
                          <Text
                            numberOfLines={1}
                            className="flex-1 pr-2 text-xs font-semibold text-foreground"
                          >
                            {sA} vs {sB}
                          </Text>
                          <Text className="text-[11px] text-muted capitalize">
                            {m.games.length > 0
                              ? m.games.map((g) => `${g.a}-${g.b}`).join(", ")
                              : m.status.replace("_", " ")}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                );
              })}
            </View>
          </View>
        ) : null}

        {/* Standings Preview */}
        <View className="rounded-2xl border border-border bg-surface p-4">
          <Text className="mb-2.5 text-sm font-bold text-foreground">
            Standings Preview
          </Text>
          {standings.length === 0 ? (
            <Text className="text-xs text-muted">
              Standings will appear after the first completed session.
            </Text>
          ) : (
            <View className="gap-2">
              {standings.slice(0, 10).map((row) => (
                <View
                  key={row.id}
                  className="flex-row items-center justify-between rounded-xl border border-border/60 bg-background px-3 py-2.5"
                >
                  <View className="flex-row items-center gap-2.5">
                    <Text className="w-5 text-xs font-bold text-muted">
                      #{row.rank}
                    </Text>
                    <View>
                      <Text className="text-xs font-bold text-foreground">
                        {row.displayName}
                      </Text>
                      {row.ladderStep !== null ? (
                        <Text className="text-[11px] text-emerald-400">
                          Step {row.ladderStep}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                  <Text className="text-xs font-semibold text-foreground">
                    {row.matchesWon}-{row.matchesLost}
                  </Text>
                </View>
              ))}
            </View>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
