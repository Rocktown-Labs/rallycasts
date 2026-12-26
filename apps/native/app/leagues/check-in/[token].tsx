import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import {
  GhostButton,
  PrimaryButton,
  SectionCard,
} from "@/components/leagues/ops-ui";
import {
  type ScoreEntryMatchup,
  ScoreEntrySheet,
} from "@/components/leagues/score-entry-sheet";
import { SignIn } from "@/components/sign-in";
import { authClient } from "@/lib/auth-client";
import {
  useMyMatchups,
  usePlayerCheckIn,
  useScoreMatchup,
  useSubmitPlayerCheckIn,
} from "@/lib/hooks/use-league-operations";
import { usePublicLeague } from "@/lib/hooks/use-leagues";
import {
  type Wave5CheckInLeagueFields,
  type Wave5MatchupFields,
} from "@/lib/league-wave5";
import {
  formatSessionWhen,
  leagueOpsErrorMessage,
  sideDisplay,
} from "@/lib/league-ops";

/**
 * Player check-in from a QR code or a link. Opens at /leagues/check-in/:token.
 * Signed-out players sign in right here, so the token stays on screen and the
 * check-in runs as soon as the session turns signed-in.
 */
export default function PlayerCheckInScreen() {
  const router = useRouter();
  const { token } = useLocalSearchParams<{ token: string }>();
  const tokenValue = token ?? "";
  const { data: sessionData, isPending: sessionPending } = authClient.useSession();

  const detail = usePlayerCheckIn(tokenValue);
  const submit = useSubmitPlayerCheckIn(tokenValue);
  const autoTokenRef = useRef<string | null>(null);

  const [scoringTarget, setScoringTarget] = useState<ScoreEntryMatchup | null>(
    null
  );
  const [scoreError, setScoreError] = useState<string | null>(null);
  const [scoreSaved, setScoreSaved] = useState<string | null>(null);

  const data = detail.data;
  const viewer = data?.viewer;
  const session = data?.session;
  const leagueId = data?.league.id ?? "";
  const timeZone = data?.league.timeZone ?? null;
  const signedIn = Boolean(sessionData?.user);
  const onRoster = viewer?.rosterStatus === "active";
  const checkedIn =
    Boolean(viewer?.checkIn) && viewer?.checkIn?.status !== "withdrawn";
  const opensAt = data?.opensAt ? new Date(data.opensAt) : null;
  const notOpenYet =
    opensAt !== null && opensAt.getTime() > Date.now() && !checkedIn;
  const closed = session
    ? session.status !== "active" && session.status !== "check_in"
    : false;
  const canCheckIn =
    signedIn && onRoster && !checkedIn && !closed && !notOpenYet;

  const myMatchups = useMyMatchups("open", signedIn && checkedIn);
  const publicLeague = usePublicLeague(leagueId);
  const scoreMatchup = useScoreMatchup(leagueId);

  useEffect(() => {
    if (autoTokenRef.current === tokenValue || !canCheckIn) {
      return;
    }
    autoTokenRef.current = tokenValue;
    submit.mutate("link");
  }, [canCheckIn, tokenValue, submit]);

  if (detail.isLoading || sessionPending) {
    return (
      <Shell>
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color="#005c23" />
        </View>
      </Shell>
    );
  }

  if (detail.error) {
    const message = leagueOpsErrorMessage(
      detail.error,
      "This check-in isn't available right now."
    );
    return (
      <Shell>
        <SectionCard title="Check-in unavailable" subtitle={message} />
      </Shell>
    );
  }

  if (!data || !session) {
    return null;
  }

  const when = formatSessionWhen(session.scheduledAt, timeZone);
  // Match by session id so two sessions in the same week never mix games.
  // Payloads from before the API PR have no sessionId, so keep the week match
  // for those rows only.
  const leagueMatchups = (myMatchups.data?.matchups ?? []).filter((m) => {
    if (m.leagueId !== leagueId) {
      return false;
    }
    const sessionId = (m as Partial<Wave5MatchupFields>).sessionId;
    return sessionId
      ? sessionId === session.id
      : m.weekNumber === session.sessionNumber;
  });
  const checkInScoring = (data?.league ?? {}) as Partial<Wave5CheckInLeagueFields>;
  const standings = publicLeague.data?.standings ?? [];
  const top5 = standings.slice(0, 5);
  const viewerStanding = standings.find(
    (row) => row.subjectId === viewer?.userId
  );
  const showViewerExtra =
    viewerStanding && !top5.some((row) => row.id === viewerStanding.id);

  return (
    <Shell>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 32 }}
      >
        <SectionCard
          title={data.league.name}
          subtitle={`${session.title || `Session ${session.sessionNumber}`} · ${when}`}
        >
          {!signedIn ? (
            <>
              <Text className="mb-3 text-sm text-foreground">
                Sign in to check in to this night.
              </Text>
              <SignIn
                returnPath={`/leagues/check-in/${encodeURIComponent(tokenValue)}`}
              />
            </>
          ) : closed ? (
            <Text className="text-sm text-foreground">
              This session is closed.
            </Text>
          ) : notOpenYet && opensAt ? (
            <Text className="text-sm text-foreground">
              Check-in opens{" "}
              {formatSessionWhen(opensAt.toISOString(), timeZone)}.
            </Text>
          ) : !onRoster ? (
            <Text className="text-sm text-foreground">
              Your account isn't on this league's roster yet. Talk to the
              organizer or use the join link.
            </Text>
          ) : checkedIn ? (
            <Text className="text-sm font-semibold text-foreground">
              You're checked in
              {session.currentRound > 0
                ? ` for Round ${session.currentRound}`
                : ""}
              .
            </Text>
          ) : (
            <>
              <Text className="mb-3 text-sm text-foreground">
                {session.checkedInCount} checked in so far.
              </Text>
              <PrimaryButton
                label="Check in"
                loading={submit.isPending}
                onPress={() => submit.mutate("link")}
              />
              {submit.error ? (
                <Text className="mt-2 text-xs text-red-400">
                  {leagueOpsErrorMessage(
                    submit.error,
                    "Check-in failed. Try again."
                  )}
                </Text>
              ) : null}
            </>
          )}
        </SectionCard>

        {signedIn && checkedIn ? (
          <SectionCard
            title="Your match"
            subtitle={
              scoreSaved ??
              "When your round starts, enter your score right here."
            }
          >
            {leagueMatchups.length === 0 ? (
              <Text className="text-xs text-muted">
                No open match assigned yet. Check back once the organizer
                generates the round.
              </Text>
            ) : (
              leagueMatchups.map((match) => {
                const sideALabel = sideDisplay(match.sideA, "Side A");
                const sideBLabel = sideDisplay(match.sideB, "Side B");
                return (
                  <View
                    key={match.id}
                    className="mb-2.5 rounded-xl border border-border bg-background p-3"
                  >
                    <Text className="text-xs font-bold text-muted">
                      Round {match.roundNumber}
                    </Text>
                    <Text className="mt-1 text-sm font-bold text-foreground">
                      {sideALabel} vs {sideBLabel}
                    </Text>
                    {match.canScore ? (
                      <View className="mt-2.5">
                        <PrimaryButton
                          label="Enter score"
                          onPress={() => {
                            setScoreError(null);
                            setScoreSaved(null);
                            setScoringTarget({
                              bestOf:
                                checkInScoring.bestOf ??
                                publicLeague.data?.league.bestOf ??
                                1,
                              games: match.games,
                              id: match.id,
                              pointTarget:
                                checkInScoring.pointTarget ??
                                publicLeague.data?.league.pointTarget ??
                                11,
                              sideALabel,
                              sideBLabel,
                              winBy:
                                checkInScoring.winBy ??
                                publicLeague.data?.league.winBy ??
                                2,
                            });
                          }}
                        />
                      </View>
                    ) : null}
                  </View>
                );
              })
            )}
          </SectionCard>
        ) : null}

        {top5.length > 0 ? (
          <SectionCard title="Standings preview">
            {top5.map((row) => (
              <View
                key={row.id}
                className="mb-1.5 flex-row items-center justify-between rounded-xl border border-border bg-background px-3 py-2"
              >
                <Text className="text-xs font-bold text-foreground">
                  #{row.rank} · {row.displayName}
                </Text>
                <Text className="text-xs text-muted">
                  {row.matchesWon}–{row.matchesLost}
                  {row.ladderStep ? ` · Step ${row.ladderStep}` : ""}
                </Text>
              </View>
            ))}
            {showViewerExtra && viewerStanding ? (
              <View className="mt-1 flex-row items-center justify-between rounded-xl border border-[#005c23] bg-[#005c23]/15 px-3 py-2">
                <Text className="text-xs font-bold text-foreground">
                  #{viewerStanding.rank} · {viewerStanding.displayName} (You)
                </Text>
                <Text className="text-xs text-emerald-400">
                  {viewerStanding.matchesWon}–{viewerStanding.matchesLost}
                  {viewerStanding.ladderStep
                    ? ` · Step ${viewerStanding.ladderStep}`
                    : ""}
                </Text>
              </View>
            ) : null}
            <View className="mt-2">
              <GhostButton
                label="View full league"
                onPress={() => router.push(`/leagues/${leagueId}` as never)}
              />
            </View>
          </SectionCard>
        ) : null}
      </ScrollView>

      <ScoreEntrySheet
        errorMessage={scoreError}
        matchup={scoringTarget}
        onClose={() => setScoringTarget(null)}
        onSubmit={(payload) => {
          if (!scoringTarget || !session.id) {
            return;
          }
          scoreMatchup.mutate(
            {
              ...payload,
              matchupId: scoringTarget.id,
              sessionId: session.id,
            },
            {
              onError: (err) => setScoreError(leagueOpsErrorMessage(err)),
              onSuccess: () => {
                setScoringTarget(null);
                setScoreSaved("Score submitted.");
              },
            }
          );
        }}
        pending={scoreMatchup.isPending}
        visible={Boolean(scoringTarget)}
      />
    </Shell>
  );
}

const Shell = ({ children }: { children: React.ReactNode }) => (
  <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
    <Stack.Screen options={{ title: "Check in" }} />
    <View className="flex-1 p-4">{children}</View>
  </SafeAreaView>
);
