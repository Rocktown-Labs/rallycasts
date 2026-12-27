import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import {
  EmptyNote,
  Field,
  GhostButton,
  PrimaryButton,
  SectionCard,
  StatusLine,
} from "@/components/leagues/ops-ui";
import {
  type ScoreEntryMatchup,
  ScoreEntrySheet,
} from "@/components/leagues/score-entry-sheet";
import { useVideos } from "@/lib/hooks";
import {
  type Wave5MatchupFields,
  isStaffedLeague,
} from "@/lib/league-wave5";
import {
  useAttachMatchupVideo,
  useAutonomousLeagueMatchups,
  useDisputeMatchup,
  useRemoveMatchupVideo,
  useScheduleMatchup,
  useScoreMatchup,
} from "@/lib/hooks/use-league-operations";
import { usePublicLeague } from "@/lib/hooks/use-leagues";
import {
  DEFAULT_SESSION_TIME,
  formatDueCountdown,
  formatSessionWhen,
  leagueOpsErrorMessage,
  sideDisplay,
  zonedDateKey,
  zonedDateTimeToIso,
  zonedTimeKey,
} from "@/lib/league-ops";

export default function ParkMatchDetailScreen() {
  const router = useRouter();
  const { id, matchupId, code } = useLocalSearchParams<{
    code?: string;
    id: string;
    matchupId: string;
  }>();
  const leagueId = id ?? "";
  const matchId = matchupId ?? "";
  const inviteCode = typeof code === "string" && code ? code : undefined;

  const publicLeague = usePublicLeague(leagueId, inviteCode);
  const matchupsQuery = useAutonomousLeagueMatchups(leagueId, inviteCode);
  const videosQuery = useVideos();

  const timeZone = publicLeague.data?.league.timeZone ?? null;
  const weeks = matchupsQuery.data?.weeks ?? [];
  const matchup = useMemo(
    () =>
      (matchupsQuery.data?.matchups ?? []).find((m) => m.id === matchId) ??
      null,
    [matchId, matchupsQuery.data?.matchups]
  );
  const weekGroup = useMemo(
    () =>
      matchup
        ? weeks.find((w) => w.weekNumber === matchup.weekNumber) ?? null
        : null,
    [matchup, weeks]
  );
  const sessionId =
    (matchup as Partial<Wave5MatchupFields> | null)?.sessionId ??
    weekGroup?.sessionId ??
    "";

  const scheduleMatchup = useScheduleMatchup(leagueId, matchId);
  const scoreMatchup = useScoreMatchup(leagueId);
  const attachVideo = useAttachMatchupVideo(leagueId, matchId);
  const removeVideo = useRemoveMatchupVideo(leagueId, matchId);
  const disputeMatchup = useDisputeMatchup(leagueId, matchId);

  const [status, setStatus] = useState<{
    message: string;
    tone: "error" | "info";
  } | null>(null);
  const [scoringTarget, setScoringTarget] = useState<ScoreEntryMatchup | null>(
    null
  );
  const [scoreError, setScoreError] = useState<string | null>(null);
  const [showSchedule, setShowSchedule] = useState(false);
  const [schedDate, setSchedDate] = useState("");
  const [schedTime, setSchedTime] = useState(DEFAULT_SESSION_TIME);
  const [showVideoPicker, setShowVideoPicker] = useState(false);
  const [castingJobId, setCastingJobId] = useState("");
  const [showDispute, setShowDispute] = useState(false);
  const [disputeReason, setDisputeReason] = useState("");

  const fail = (err: unknown) =>
    setStatus({ message: leagueOpsErrorMessage(err), tone: "error" });
  const ok = (message: string) => setStatus({ message, tone: "info" });

  if (publicLeague.isLoading || matchupsQuery.isLoading) {
    return (
      <SafeAreaView
        edges={["bottom"]}
        className="flex-1 items-center justify-center bg-background"
      >
        <ActivityIndicator color="#005c23" />
      </SafeAreaView>
    );
  }

  if (!matchup) {
    return (
      <SafeAreaView
        edges={["bottom"]}
        className="flex-1 items-center justify-center bg-background px-6"
      >
        <Stack.Screen options={{ title: "Match Details" }} />
        <EmptyNote>Matchup not found.</EmptyNote>
        <GhostButton label="Back" onPress={() => router.back()} />
      </SafeAreaView>
    );
  }

  const sideALabel = sideDisplay(matchup.sideA, "Side A");
  const sideBLabel = sideDisplay(matchup.sideB, "Side B");
  const dueCountdown = formatDueCountdown(matchup.dueAt);

  const handleSaveSchedule = () => {
    const iso = zonedDateTimeToIso(
      schedDate.trim(),
      schedTime.trim(),
      timeZone
    );
    if (!iso) {
      fail(new Error("Enter a valid date (YYYY-MM-DD) and time (HH:MM)."));
      return;
    }
    scheduleMatchup.mutate(Date.parse(iso), {
      onError: fail,
      onSuccess: () => {
        setShowSchedule(false);
        ok("Match time updated.");
      },
    });
  };

  const handleSendDispute = () => {
    if (disputeReason.trim().length < 3) {
      fail(new Error("Enter a brief reason for disputing this score."));
      return;
    }
    disputeMatchup.mutate(disputeReason.trim(), {
      onError: fail,
      onSuccess: () => {
        setShowDispute(false);
        setDisputeReason("");
        ok("Score disputed. An organizer will review.");
      },
    });
  };

  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <Stack.Screen
        options={{ title: `Week ${matchup.weekNumber} · Match` }}
      />
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        showsVerticalScrollIndicator={false}
      >
        <StatusLine message={status?.message ?? null} tone={status?.tone} />
        {isStaffedLeague(publicLeague.data?.league.operationMode) ? (
          <SectionCard title="Plays on Game Day">
            <Text className="text-xs text-muted">
              This league is staffed. Scores are entered by the league team on
              Game Day, so there is nothing to submit from here.
            </Text>
          </SectionCard>
        ) : null}

        <SectionCard
          title={`${sideALabel} vs ${sideBLabel}`}
          subtitle={`${publicLeague.data?.league.name ?? "League"} · Round ${matchup.roundNumber}`}
        >
          <View className="mb-3 flex-row flex-wrap gap-2">
            <View className="rounded-md border border-border bg-background px-2.5 py-1">
              <Text className="text-[11px] font-bold capitalize text-foreground">
                {matchup.status.replace("_", " ")}
              </Text>
            </View>
            {dueCountdown ? (
              <View className="rounded-md bg-[#005c23] px-2.5 py-1">
                <Text className="text-[11px] font-bold text-white">
                  {dueCountdown}
                </Text>
              </View>
            ) : null}
          </View>

          {matchup.scheduledFor ? (
            <Text className="mb-2 text-xs text-foreground">
              Scheduled: {formatSessionWhen(matchup.scheduledFor, timeZone)}
            </Text>
          ) : (
            <Text className="mb-2 text-xs text-muted">
              No scheduled time set yet.
            </Text>
          )}

          {matchup.games.length > 0 ? (
            <Text className="mb-3 text-sm font-bold text-emerald-400">
              Score: {matchup.games.map((g) => `${g.a}–${g.b}`).join(", ")}
            </Text>
          ) : null}

          <View className="gap-2">
            {matchup.canScore && sessionId ? (
              <PrimaryButton
                label="Enter score"
                onPress={() => {
                  setScoreError(null);
                  setScoringTarget({
                    bestOf: publicLeague.data?.league.bestOf ?? 1,
                    games: matchup.games,
                    id: matchup.id,
                    pointTarget: publicLeague.data?.league.pointTarget ?? 11,
                    sideALabel,
                    sideBLabel,
                    winBy: publicLeague.data?.league.winBy ?? 2,
                  });
                }}
              />
            ) : null}

            {matchup.canSchedule ? (
              <GhostButton
                label={
                  matchup.scheduledFor
                    ? "Change match time"
                    : "Propose match time"
                }
                onPress={() => {
                  if (matchup.scheduledFor) {
                    setSchedDate(zonedDateKey(matchup.scheduledFor, timeZone));
                    setSchedTime(zonedTimeKey(matchup.scheduledFor, timeZone));
                  } else {
                    setSchedDate(
                      zonedDateKey(new Date().toISOString(), timeZone)
                    );
                    setSchedTime(DEFAULT_SESSION_TIME);
                  }
                  setShowSchedule(true);
                }}
              />
            ) : null}

            {matchup.canDispute ? (
              <GhostButton
                destructive
                label="Dispute score (48h)"
                onPress={() => setShowDispute(true)}
              />
            ) : null}
          </View>
        </SectionCard>

        <SectionCard
          title="Match video"
          subtitle="Attach a video from your library or link a caster job."
        >
          {matchup.video ? (
            <View className="gap-2">
              <Text className="text-xs font-semibold text-foreground">
                Attached video ({matchup.video.status})
              </Text>
              <View className="flex-row gap-2">
                <View className="flex-1">
                  <PrimaryButton
                    label="Watch video"
                    onPress={() =>
                      router.push(`/videos/${matchup.video?.id}` as never)
                    }
                  />
                </View>
                <View className="flex-1">
                  <GhostButton
                    destructive
                    disabled={removeVideo.isPending}
                    label="Remove"
                    onPress={() =>
                      Alert.alert("Remove match video?", undefined, [
                        { style: "cancel", text: "Cancel" },
                        {
                          onPress: () =>
                            removeVideo.mutate(undefined, {
                              onError: fail,
                              onSuccess: () => ok("Video removed."),
                            }),
                          style: "destructive",
                          text: "Remove",
                        },
                      ])
                    }
                  />
                </View>
              </View>
            </View>
          ) : matchup.castingJobId ? (
            <View className="gap-2">
              <Text className="text-xs text-foreground">
                Linked caster job: {matchup.castingJobId}
              </Text>
              <GhostButton
                destructive
                disabled={removeVideo.isPending}
                label="Remove caster link"
                onPress={() =>
                  removeVideo.mutate(undefined, {
                    onError: fail,
                    onSuccess: () => ok("Video link removed."),
                  })
                }
              />
            </View>
          ) : (
            <GhostButton
              label="Attach video or caster job"
              onPress={() => setShowVideoPicker(true)}
            />
          )}
        </SectionCard>
      </ScrollView>

      <ScoreEntrySheet
        errorMessage={scoreError}
        matchup={scoringTarget}
        onClose={() => setScoringTarget(null)}
        onSubmit={(payload) => {
          if (!scoringTarget || !sessionId) {
            return;
          }
          scoreMatchup.mutate(
            {
              ...payload,
              matchupId: scoringTarget.id,
              sessionId,
            },
            {
              onError: (err) => setScoreError(leagueOpsErrorMessage(err)),
              onSuccess: () => {
                setScoringTarget(null);
                ok("Score submitted.");
              },
            }
          );
        }}
        pending={scoreMatchup.isPending}
        visible={Boolean(scoringTarget)}
      />

      <Modal
        animationType="slide"
        onRequestClose={() => setShowSchedule(false)}
        transparent
        visible={showSchedule}
      >
        <View className="flex-1 justify-end bg-black/70">
          <View className="rounded-t-3xl border-t border-border bg-surface p-5">
            <Text className="mb-3 text-base font-bold text-foreground">
              Propose match time
            </Text>
            <Field
              label="Date (YYYY-MM-DD)"
              onChangeText={setSchedDate}
              placeholder="2027-02-15"
              value={schedDate}
            />
            <Field
              label="Time (HH:MM)"
              onChangeText={setSchedTime}
              placeholder="18:30"
              value={schedTime}
            />
            <View className="flex-row gap-2">
              <View className="flex-1">
                <GhostButton
                  label="Cancel"
                  onPress={() => setShowSchedule(false)}
                />
              </View>
              <View className="flex-1">
                <PrimaryButton
                  label="Save time"
                  loading={scheduleMatchup.isPending}
                  onPress={handleSaveSchedule}
                />
              </View>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        animationType="slide"
        onRequestClose={() => setShowVideoPicker(false)}
        transparent
        visible={showVideoPicker}
      >
        <View className="flex-1 justify-end bg-black/70">
          <View className="max-h-[80%] rounded-t-3xl border-t border-border bg-surface p-5">
            <Text className="mb-3 text-base font-bold text-foreground">
              Attach video
            </Text>
            <ScrollView showsVerticalScrollIndicator={false}>
              {(videosQuery.data?.videos ?? []).slice(0, 10).map((vid) => (
                <Pressable
                  key={vid.id}
                  onPress={() =>
                    attachVideo.mutate(
                      { videoAssetId: vid.id },
                      {
                        onError: fail,
                        onSuccess: () => {
                          setShowVideoPicker(false);
                          ok("Video attached.");
                        },
                      }
                    )
                  }
                  className="mb-2 rounded-xl border border-border bg-background p-3"
                >
                  <Text
                    numberOfLines={1}
                    className="text-xs font-bold text-foreground"
                  >
                    {vid.title}
                  </Text>
                </Pressable>
              ))}

              <Field
                autoCapitalize="none"
                label="Or link caster job ID"
                onChangeText={setCastingJobId}
                placeholder="job_..."
                value={castingJobId}
              />
              <View className="flex-row gap-2">
                <View className="flex-1">
                  <GhostButton
                    label="Close"
                    onPress={() => setShowVideoPicker(false)}
                  />
                </View>
                <View className="flex-1">
                  <PrimaryButton
                    disabled={!castingJobId.trim()}
                    label="Link job"
                    loading={attachVideo.isPending}
                    onPress={() =>
                      attachVideo.mutate(
                        { castingJobId: castingJobId.trim() },
                        {
                          onError: fail,
                          onSuccess: () => {
                            setShowVideoPicker(false);
                            setCastingJobId("");
                            ok("Caster job linked.");
                          },
                        }
                      )
                    }
                  />
                </View>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal
        animationType="slide"
        onRequestClose={() => setShowDispute(false)}
        transparent
        visible={showDispute}
      >
        <View className="flex-1 justify-end bg-black/70">
          <View className="rounded-t-3xl border-t border-border bg-surface p-5">
            <Text className="mb-2 text-base font-bold text-foreground">
              Dispute reported score
            </Text>
            <TextInput
              multiline
              numberOfLines={3}
              onChangeText={setDisputeReason}
              placeholder="Explain what needs to be corrected..."
              placeholderTextColor="#71717a"
              value={disputeReason}
              className="mb-4 rounded-xl border border-border bg-background p-3 text-sm text-foreground"
            />
            <View className="flex-row gap-2">
              <View className="flex-1">
                <GhostButton
                  label="Cancel"
                  onPress={() => setShowDispute(false)}
                />
              </View>
              <View className="flex-1">
                <PrimaryButton
                  label="Submit dispute"
                  loading={disputeMatchup.isPending}
                  onPress={handleSendDispute}
                />
              </View>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}
