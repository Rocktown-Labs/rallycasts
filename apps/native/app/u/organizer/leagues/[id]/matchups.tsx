import { Stack, useLocalSearchParams } from "expo-router";
import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import {
  EmptyNote,
  GhostButton,
  Pill,
  PrimaryButton,
  SectionCard,
  StatusLine,
} from "@/components/leagues/ops-ui";
import {
  type ScoreEntryMatchup,
  ScoreEntrySheet,
} from "@/components/leagues/score-entry-sheet";
import { useLeague } from "@/lib/hooks/use-leagues";
import {
  type SessionRoundMatchup,
  useCompleteRound,
  useDeleteOrVoidMatchup,
  useEndSession,
  useGenerateMatchups,
  useLeagueSessions,
  useScoreMatchup,
  useSessionMatchups,
} from "@/lib/hooks/use-league-operations";
import {
  formatSessionWhen,
  isLeagueApiCode,
  leagueOpsErrorMessage,
  pickDeskSession,
  sessionStatusLabel,
  sideDisplay,
} from "@/lib/league-ops";

export default function OrganizerMatchupsScreen() {
  const { id, sessionId: initialSessionId } = useLocalSearchParams<{
    id: string;
    sessionId?: string;
  }>();
  const leagueId = id ?? "";

  const league = useLeague(leagueId);
  const sessions = useLeagueSessions(leagueId);
  const timeZone = league.data?.league.timeZone ?? null;
  const list = sessions.data?.sessions ?? [];

  const [pickedId, setPickedId] = useState<string | null>(
    initialSessionId ?? null
  );
  const [status, setStatus] = useState<{
    message: string;
    tone: "error" | "info";
  } | null>(null);
  const [scoringTarget, setScoringTarget] = useState<ScoreEntryMatchup | null>(
    null
  );
  const [scoreError, setScoreError] = useState<string | null>(null);
  const [byes, setByes] = useState<string[]>([]);

  const session = useMemo(() => {
    const chosen = list.find((s) => s.id === pickedId);
    return chosen ?? pickDeskSession(list) ?? list[0] ?? null;
  }, [list, pickedId]);
  const sessionId = session?.id ?? null;
  const live = session?.status === "active";

  useEffect(() => {
    if (!pickedId && session) {
      setPickedId(session.id);
    }
  }, [pickedId, session]);

  const matchupsQuery = useSessionMatchups(leagueId, sessionId, live);
  const generate = useGenerateMatchups(leagueId);
  const completeRound = useCompleteRound(leagueId);
  const scoreMatchup = useScoreMatchup(leagueId);
  const deleteOrVoid = useDeleteOrVoidMatchup(leagueId);
  const endSession = useEndSession(leagueId);

  const fail = (err: unknown) =>
    setStatus({ message: leagueOpsErrorMessage(err), tone: "error" });
  const ok = (message: string) => setStatus({ message, tone: "info" });

  const rounds = matchupsQuery.data?.rounds ?? [];
  const progress = matchupsQuery.data?.progress;
  const currentRoundNumber =
    rounds.at(-1)?.roundNumber ?? session?.currentRound ?? 0;
  const nextRoundNumber = (session?.currentRound ?? 0) + 1;

  const handleGenerate = (replaceRound = false, overrideRounds = false) => {
    if (!sessionId) {
      return;
    }
    const targetRound = replaceRound
      ? Math.max(1, currentRoundNumber)
      : nextRoundNumber;
    generate.mutate(
      {
        overrideRounds,
        replaceRound,
        roundNumber: targetRound,
        sessionId,
      },
      {
        onError: (err) => {
          if (!overrideRounds && isLeagueApiCode(err, "ROUNDS_EXHAUSTED")) {
            Alert.alert(
              "All configured rounds generated",
              "Generate an extra round anyway?",
              [
                { style: "cancel", text: "Cancel" },
                {
                  onPress: () => handleGenerate(replaceRound, true),
                  text: "Generate extra round",
                },
              ]
            );
            return;
          }
          fail(err);
        },
        onSuccess: (res) => {
          const byeNames = [
            ...new Set(
              (res?.byes ?? [])
                .map((b) => b.teamName || b.displayName || "")
                .filter(Boolean)
            ),
          ];
          setByes(byeNames);
          ok(
            replaceRound
              ? `Round ${targetRound} replaced.`
              : `Round ${targetRound} generated.`
          );
        },
      }
    );
  };

  const handleEndRound = (force = false) => {
    if (!sessionId || currentRoundNumber < 1) {
      return;
    }
    completeRound.mutate(
      { force, roundNumber: currentRoundNumber, sessionId },
      {
        onError: (err) => {
          if (
            !force &&
            isLeagueApiCode(err, "ROUND_HAS_PENDING_MATCHUPS")
          ) {
            Alert.alert(
              "Unfinished matchups",
              "Void remaining open matchups and end this round?",
              [
                { style: "cancel", text: "Keep open" },
                {
                  onPress: () => handleEndRound(true),
                  style: "destructive",
                  text: "Void & end round",
                },
              ]
            );
            return;
          }
          fail(err);
        },
        onSuccess: () => ok(`Round ${currentRoundNumber} completed.`),
      }
    );
  };

  const handleEndSession = (force = false) => {
    if (!sessionId) {
      return;
    }
    endSession.mutate(
      { force, sessionId },
      {
        onError: (err) => {
          if (
            !force &&
            isLeagueApiCode(err, "SESSION_HAS_PENDING_MATCHUPS")
          ) {
            Alert.alert("Some matches need scores", leagueOpsErrorMessage(err), [
              { style: "cancel", text: "Keep open" },
              {
                onPress: () => handleEndSession(true),
                style: "destructive",
                text: "End anyway",
              },
            ]);
            return;
          }
          fail(err);
        },
        onSuccess: (res) => {
          const data = res as {
            ladderMoves?: { delta: number; fromStep: number; toStep: number; userId: string }[];
          };
          const moved = (data?.ladderMoves ?? []).filter((m) => m.delta !== 0);
          ok(
            moved.length > 0
              ? `Session ended. ${moved.length} ladder step move(s) recorded.`
              : "Session ended and standings updated."
          );
        },
      }
    );
  };

  const handleVoidOrDelete = (matchup: SessionRoundMatchup) => {
    if (!sessionId) {
      return;
    }
    const isFinished =
      matchup.status === "completed" ||
      matchup.status === "forfeit" ||
      matchup.status === "disputed";
    Alert.alert(
      isFinished ? "Void completed matchup?" : "Remove matchup?",
      isFinished
        ? "This removes the score from standings and marks the matchup void."
        : "This deletes the unplayed matchup from the round.",
      [
        { style: "cancel", text: "Cancel" },
        {
          onPress: () => {
            deleteOrVoid.mutate(
              { force: isFinished, matchupId: matchup.id, sessionId },
              {
                onError: fail,
                onSuccess: () =>
                  ok(isFinished ? "Matchup voided." : "Matchup removed."),
              }
            );
          },
          style: "destructive",
          text: isFinished ? "Void matchup" : "Remove",
        },
      ]
    );
  };

  if (league.isLoading || sessions.isLoading) {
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
      <Stack.Screen options={{ title: "Game Day Matchups" }} />
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        showsVerticalScrollIndicator={false}
      >
        <StatusLine message={status?.message ?? null} tone={status?.tone} />

        {league.isError || sessions.isError ? (
          <EmptyNote>
            {leagueOpsErrorMessage(league.error ?? sessions.error)}
          </EmptyNote>
        ) : list.length === 0 ? (
          <EmptyNote>
            No sessions yet. Generate one on the Schedule screen first.
          </EmptyNote>
        ) : (
          <>
            <View className="mb-3 flex-row flex-wrap gap-2">
              {list.map((s) => (
                <Pill
                  key={s.id}
                  active={s.id === sessionId}
                  label={`${s.title || `Session ${s.sessionNumber}`} · ${sessionStatusLabel(s.status)}`}
                  onPress={() => {
                    setByes([]);
                    setPickedId(s.id);
                  }}
                />
              ))}
            </View>

            {session ? (
              <Text className="mb-3 text-xs text-muted">
                {formatSessionWhen(session.scheduledAt, timeZone)}
              </Text>
            ) : null}

            <SectionCard
              title="Round controls"
              subtitle={
                progress
                  ? `${progress.completed}/${progress.total} matchups scored`
                  : "Start the session on Check-in desk before generating rounds."
              }
            >
              <View className="gap-2">
                {live ? (
                  <PrimaryButton
                    label={`Generate Round ${nextRoundNumber}`}
                    loading={generate.isPending}
                    onPress={() => handleGenerate(false)}
                  />
                ) : (
                  <Text className="text-xs text-muted">
                    Session must be in progress to generate or score rounds.
                  </Text>
                )}

                {/* Only show Replace/End while the latest generated round is still open (not yet completed). */}
                {live && currentRoundNumber > (session?.currentRound ?? 0) ? (
                  <View className="flex-row gap-2">
                    <View className="flex-1">
                      <GhostButton
                        disabled={generate.isPending}
                        label={`Replace R${currentRoundNumber}`}
                        onPress={() => handleGenerate(true)}
                      />
                    </View>
                    <View className="flex-1">
                      <GhostButton
                        disabled={completeRound.isPending}
                        label={`End Round ${currentRoundNumber}`}
                        onPress={() => handleEndRound(false)}
                      />
                    </View>
                  </View>
                ) : null}

                {live ? (
                  <GhostButton
                    disabled={endSession.isPending}
                    label="End Session & Save Standings"
                    onPress={() => handleEndSession(false)}
                  />
                ) : null}
              </View>
            </SectionCard>

            {byes.length > 0 ? (
              <SectionCard title="Byes this round">
                <Text className="text-xs text-foreground">
                  {byes.join(", ")}
                </Text>
              </SectionCard>
            ) : null}

            {matchupsQuery.isLoading ? (
              <ActivityIndicator color="#005c23" />
            ) : matchupsQuery.isError ? (
              <EmptyNote>
                {leagueOpsErrorMessage(matchupsQuery.error)}
              </EmptyNote>
            ) : rounds.length === 0 ? (
              <EmptyNote>
                No matchups generated yet for this session.
              </EmptyNote>
            ) : (
              rounds.map((round) => (
                <SectionCard
                  key={`round-${round.roundNumber}`}
                  title={`Round ${round.roundNumber}`}
                  subtitle={`${round.matchups.length} matchup(s)`}
                >
                  {round.matchups.map((matchup) => {
                    const sideALabel = sideDisplay(matchup.sideA, "Side A");
                    const sideBLabel = sideDisplay(matchup.sideB, "Side B");
                    const hasSubA = matchup.sideA.players.some((p) => p.isSub);
                    const hasSubB = matchup.sideB.players.some((p) => p.isSub);
                    const isVoid = matchup.status === "void";

                    return (
                      <View
                        key={matchup.id}
                        className="mb-3 rounded-xl border border-border bg-background p-3"
                      >
                        <View className="mb-2 flex-row items-center justify-between">
                          <Text className="text-[11px] font-bold text-muted">
                            {matchup.courtLabel || "Court TBD"}
                            {matchup.poolLabel ? ` · ${matchup.poolLabel}` : ""}
                          </Text>
                          <View className="rounded border border-border px-2 py-0.5">
                            <Text className="text-[10px] font-semibold capitalize text-foreground">
                              {matchup.status.replace("_", " ")}
                            </Text>
                          </View>
                        </View>

                        <View className="gap-1.5">
                          <View className="flex-row items-center justify-between">
                            <View className="flex-1 flex-row items-center gap-1.5 pr-2">
                              <Text
                                className={`text-sm font-bold ${
                                  matchup.winnerSide === "a"
                                    ? "text-emerald-400"
                                    : "text-foreground"
                                }`}
                              >
                                {sideALabel}
                              </Text>
                              {hasSubA ? (
                                <View className="rounded bg-[#005c23] px-1.5 py-0.5">
                                  <Text className="text-[9px] font-bold text-white">
                                    SUB
                                  </Text>
                                </View>
                              ) : null}
                            </View>
                            <Text className="text-sm font-black text-foreground">
                              {matchup.sideA.score ?? "–"}
                            </Text>
                          </View>

                          <View className="flex-row items-center justify-between">
                            <View className="flex-1 flex-row items-center gap-1.5 pr-2">
                              <Text
                                className={`text-sm font-bold ${
                                  matchup.winnerSide === "b"
                                    ? "text-emerald-400"
                                    : "text-foreground"
                                }`}
                              >
                                {sideBLabel}
                              </Text>
                              {hasSubB ? (
                                <View className="rounded bg-[#005c23] px-1.5 py-0.5">
                                  <Text className="text-[9px] font-bold text-white">
                                    SUB
                                  </Text>
                                </View>
                              ) : null}
                            </View>
                            <Text className="text-sm font-black text-foreground">
                              {matchup.sideB.score ?? "–"}
                            </Text>
                          </View>
                        </View>

                        {matchup.games.length > 0 ? (
                          <Text className="mt-1.5 text-[11px] text-muted">
                            Games:{" "}
                            {matchup.games
                              .map((g) => `${g.a}–${g.b}`)
                              .join(", ")}
                          </Text>
                        ) : null}

                        {!isVoid ? (
                          <View className="mt-3 flex-row gap-2">
                            <View className="flex-1">
                              <GhostButton
                                label={
                                  matchup.status === "completed" ||
                                  matchup.status === "forfeit" ||
                                  matchup.status === "disputed"
                                    ? "Edit score"
                                    : "Enter score"
                                }
                                onPress={() => {
                                  setScoreError(null);
                                  setScoringTarget({
                                    bestOf: matchup.bestOf,
                                    games: matchup.games,
                                    id: matchup.id,
                                    pointTarget: matchup.pointTarget,
                                    sideALabel,
                                    sideBLabel,
                                    winBy: matchup.winBy,
                                  });
                                }}
                              />
                            </View>
                            <View className="flex-1">
                              <GhostButton
                                destructive
                                label={
                                  matchup.status === "scheduled" ||
                                  matchup.status === "in_progress"
                                    ? "Delete"
                                    : "Void"
                                }
                                onPress={() => handleVoidOrDelete(matchup)}
                              />
                            </View>
                          </View>
                        ) : null}
                      </View>
                    );
                  })}
                </SectionCard>
              ))
            )}
          </>
        )}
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
                ok("Score saved.");
              },
            }
          );
        }}
        pending={scoreMatchup.isPending}
        visible={Boolean(scoringTarget)}
      />
    </SafeAreaView>
  );
}
