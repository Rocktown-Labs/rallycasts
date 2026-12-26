import { Stack, useLocalSearchParams, useRouter } from "expo-router";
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
import { CheckInQrCard } from "@/components/leagues/check-in-qr-card";
import { useLeague } from "@/lib/hooks/use-leagues";
import {
  type CheckInSort,
  type DeskParticipant,
  useCheckInTokenForSession,
  useEndSession,
  useGenerateMatchups,
  useIssueCheckInToken,
  useLeagueCheckIns,
  useLeagueSessions,
  useRevokeCheckInToken,
  useStartSession,
  useTapCheckIn,
  useUpdateCheckIn,
  useWithdrawCheckIn,
} from "@/lib/hooks/use-league-operations";
import {
  formatSessionWhen,
  isLeagueApiCode,
  leagueOpsErrorMessage,
  pickDeskSession,
  sessionActions,
  sessionStatusLabel,
} from "@/lib/league-ops";

const SORTS: { label: string; value: CheckInSort }[] = [
  { label: "Standing", value: "standing" },
  { label: "Rating", value: "rating" },
  { label: "Name", value: "name" },
];

const STATUS_LABEL: Record<DeskParticipant["status"], string> = {
  checked_in: "Checked in",
  not_checked_in: "Not checked in",
  sitting_out: "Sitting out",
  withdrawn: "Withdrawn",
};

export default function OrganizerCheckInDeskScreen() {
  const { id, sessionId: initialSessionId } = useLocalSearchParams<{
    id: string;
    sessionId?: string;
  }>();
  const leagueId = id ?? "";
  const router = useRouter();

  const league = useLeague(leagueId);
  const sessions = useLeagueSessions(leagueId);
  const timeZone = league.data?.league.timeZone ?? null;
  const list = sessions.data?.sessions ?? [];

  const [pickedId, setPickedId] = useState<string | null>(initialSessionId ?? null);
  const [sort, setSort] = useState<CheckInSort>("standing");
  const [status, setStatus] = useState<{ message: string; tone: "error" | "info" } | null>(null);

  const session = useMemo(() => {
    const chosen = list.find((s) => s.id === pickedId);
    return chosen ?? pickDeskSession(list) ?? list[0] ?? null;
  }, [list, pickedId]);
  const sessionId = session?.id ?? null;
  const live = session?.status === "active" || session?.status === "check_in";
  const actions = sessionActions(session?.status ?? "");
  const closed = session?.status === "completed" || session?.status === "cancelled";

  useEffect(() => {
    if (!pickedId && session) {
      setPickedId(session.id);
    }
  }, [pickedId, session]);

  const desk = useLeagueCheckIns(leagueId, sessionId, sort, live);
  const tap = useTapCheckIn(leagueId);
  const update = useUpdateCheckIn(leagueId);
  const withdraw = useWithdrawCheckIn(leagueId);
  const startSession = useStartSession(leagueId);
  const endSession = useEndSession(leagueId);
  const generateRound1 = useGenerateMatchups(leagueId);

  const tokenActive = Boolean(session?.checkInTokenActive);
  const token = useCheckInTokenForSession(leagueId, sessionId, tokenActive);
  const issue = useIssueCheckInToken(leagueId);
  const revoke = useRevokeCheckInToken(leagueId);

  const fail = (err: unknown) => setStatus({ message: leagueOpsErrorMessage(err), tone: "error" });
  const ok = (message: string) => setStatus({ message, tone: "info" });
  const goToMatchups = () => {
    if (sessionId) {
      router.push(
        `/u/organizer/leagues/${leagueId}/matchups?sessionId=${sessionId}` as never
      );
    }
  };

  const runEnd = (force: boolean) => {
    if (!sessionId) {
      return;
    }
    endSession.mutate(
      { force, sessionId },
      {
        onError: (err) => {
          if (!force && isLeagueApiCode(err, "SESSION_HAS_PENDING_MATCHUPS")) {
            Alert.alert("Some matches need scores", leagueOpsErrorMessage(err), [
              { style: "cancel", text: "Keep open" },
              { onPress: () => runEnd(true), style: "destructive", text: "End anyway" },
            ]);
            return;
          }
          fail(err);
        },
        onSuccess: () => ok("Session ended."),
      }
    );
  };

  const tapIn = (person: DeskParticipant, late = false) => {
    if (!sessionId) return;
    tap.mutate(
      { late, sessionId, userId: person.userId },
      { onError: fail, onSuccess: () => ok(`${person.displayName} checked in.`) }
    );
  };

  const setStatusFor = (
    person: DeskParticipant,
    next: "checked_in" | "sitting_out"
  ) => {
    if (!sessionId) return;
    update.mutate(
      { json: { status: next }, sessionId, userId: person.userId },
      {
        onError: fail,
        onSuccess: () => ok(next === "checked_in" ? `${person.displayName} is playing.` : `${person.displayName} is sitting out.`),
      }
    );
  };

  const playNow = (person: DeskParticipant) => {
    if (!sessionId) return;
    update.mutate(
      { json: { playNow: true }, sessionId, userId: person.userId },
      { onError: fail, onSuccess: () => ok(`${person.displayName} is in the next round.`) }
    );
  };

  const withdrawPerson = (person: DeskParticipant) => {
    if (!sessionId) return;
    withdraw.mutate(
      { sessionId, userId: person.userId },
      { onError: fail, onSuccess: () => ok(`${person.displayName} withdrawn.`) }
    );
  };

  const rows = desk.data?.participants ?? [];
  const counts = desk.data?.counts;

  if (league.isLoading || sessions.isLoading) {
    return (
      <SafeAreaView edges={["bottom"]} className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator color="#005c23" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <Stack.Screen options={{ title: "Check-in desk" }} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }} showsVerticalScrollIndicator={false}>
        <StatusLine message={status?.message ?? null} tone={status?.tone} />

        {list.length === 0 ? (
          <EmptyNote>No sessions yet. Generate one on the Schedule screen first.</EmptyNote>
        ) : (
          <>
            <View className="mb-3 flex-row flex-wrap gap-2">
              {list.map((s) => (
                <Pill
                  key={s.id}
                  active={s.id === sessionId}
                  label={`${s.title || `Session ${s.sessionNumber}`} · ${sessionStatusLabel(s.status)}`}
                  onPress={() => setPickedId(s.id)}
                />
              ))}
            </View>

            {session ? (
              <Text className="mb-3 text-xs text-muted">{formatSessionWhen(session.scheduledAt, timeZone)}</Text>
            ) : null}

            <View className="mb-4 flex-row flex-wrap gap-2">
              <Stat label="Roster" value={counts?.roster ?? 0} />
              <Stat label="Checked in" value={counts?.checkedIn ?? 0} />
              <Stat label="Playing" value={counts?.playing ?? 0} />
              <Stat label="Sitting out" value={counts?.sittingOut ?? 0} />
              <Stat label="Not in yet" value={counts?.notCheckedIn ?? 0} />
            </View>

            <SectionCard title="Session" subtitle="Start the night, end it, or open check-in.">
              <View className="flex-row gap-2">
                {actions.canStart ? (
                  <View className="flex-1">
                    <PrimaryButton label="Start session" loading={startSession.isPending} onPress={() => sessionId && startSession.mutate(sessionId, { onError: fail, onSuccess: () => ok("Session started.") })} />
                  </View>
                ) : null}
                {actions.canEnd ? (
                  <View className="flex-1">
                    <GhostButton label="End session" disabled={endSession.isPending} onPress={() => runEnd(false)} />
                  </View>
                ) : null}
              </View>
              {live ? null : <Text className="mt-2 text-xs text-muted">Check-in is open once the session is in check-in or in progress.</Text>}
              {session?.status === "active" && sessionId ? (
                <View className="mt-2 flex-row gap-2">
                  {session.currentRound === 0 && session.roundCount === 0 ? (
                    <View className="flex-1">
                      <PrimaryButton
                        label="Generate Round 1"
                        loading={generateRound1.isPending}
                        onPress={() =>
                          generateRound1.mutate(
                            { roundNumber: 1, sessionId },
                            {
                              onError: fail,
                              onSuccess: () => {
                                ok("Round 1 generated.");
                                goToMatchups();
                              },
                            }
                          )
                        }
                      />
                    </View>
                  ) : null}
                  <View className="flex-1">
                    <GhostButton
                      label="Go to Matchups"
                      onPress={goToMatchups}
                    />
                  </View>
                </View>
              ) : null}
            </SectionCard>

            {closed ? (
              <Text className="mb-4 text-center text-xs text-muted">
                This session is finished, so check-in is closed. The list below is read-only.
              </Text>
            ) : (
            <SectionCard title="Check-in QR" subtitle="Players scan this on their phones to check in.">
              {tokenActive && token.data ? (
                <CheckInQrCard
                  expiresLabel={token.data.expiresAt ? formatSessionWhen(token.data.expiresAt, timeZone) : null}
                  path={token.data.path}
                  pending={issue.isPending || revoke.isPending}
                  onNewCode={() => sessionId && issue.mutate({ rotate: true, sessionId }, { onError: fail, onSuccess: () => ok("New QR code issued. The old one no longer works.") })}
                  onTurnOff={() => sessionId && revoke.mutate(sessionId, { onError: fail, onSuccess: () => ok("Check-in QR turned off.") })}
                />
              ) : (
                <PrimaryButton
                  disabled={!sessionId}
                  label="Open check-in QR"
                  loading={issue.isPending || token.isFetching}
                  onPress={() => sessionId && issue.mutate({ rotate: false, sessionId }, { onError: fail, onSuccess: () => ok("Check-in QR is live.") })}
                />
              )}
            </SectionCard>
            )}

            <SectionCard title="Players" subtitle="Tap a player to check them in, sit them out or withdraw them.">
              <View className="mb-3 flex-row gap-2">
                {SORTS.map((s) => (
                  <Pill key={s.value} active={sort === s.value} label={s.label} onPress={() => setSort(s.value)} />
                ))}
              </View>
              {desk.isLoading ? <ActivityIndicator color="#005c23" /> : null}
              {!desk.isLoading && rows.length === 0 ? <EmptyNote>No players on this roster yet.</EmptyNote> : null}
              {rows.map((person) => (
                <View key={person.userId} className="mb-2 rounded-xl border border-border bg-background p-3">
                  <View className="flex-row items-center justify-between">
                    <View className="flex-1 pr-2">
                      <Text className="text-sm font-semibold text-foreground">
                        {person.standingRank ? `${person.standingRank}. ` : ""}
                        {person.displayName}
                      </Text>
                      <Text className="text-xs text-muted">
                        {STATUS_LABEL[person.status]}
                        {person.late ? " · Late" : ""}
                        {person.teamName ? ` · ${person.teamName}` : ""}
                        {person.rating !== null ? ` · ${person.rating}` : ""}
                      </Text>
                    </View>
                  </View>
                  {closed ? null : (
                  <View className="mt-2 flex-row flex-wrap gap-2">
                    {person.status === "not_checked_in" || person.status === "withdrawn" ? (
                      <View className="flex-1">
                        <GhostButton label="Check in" disabled={tap.isPending} onPress={() => tapIn(person)} />
                      </View>
                    ) : null}
                    {person.status === "not_checked_in" ? (
                      <View className="flex-1">
                        <GhostButton label="Late arrival" disabled={tap.isPending} onPress={() => tapIn(person, true)} />
                      </View>
                    ) : null}
                    {person.status === "checked_in" ? (
                      <View className="flex-1">
                        <GhostButton label="Sit out" disabled={update.isPending} onPress={() => setStatusFor(person, "sitting_out")} />
                      </View>
                    ) : null}
                    {person.status === "sitting_out" ? (
                      <View className="flex-1">
                        <GhostButton label="Play" disabled={update.isPending} onPress={() => setStatusFor(person, "checked_in")} />
                      </View>
                    ) : null}
                    {person.status === "checked_in" &&
                    (person.availableFromRound ?? 0) > (session?.currentRound ?? 0) ? (
                      <View className="flex-1">
                        <GhostButton label="Play now" disabled={update.isPending} onPress={() => playNow(person)} />
                      </View>
                    ) : null}
                    {person.status === "checked_in" || person.status === "sitting_out" ? (
                      <View className="flex-1">
                        <GhostButton destructive label="Withdraw" disabled={withdraw.isPending} onPress={() => withdrawPerson(person)} />
                      </View>
                    ) : null}
                  </View>
                  )}
                </View>
              ))}
            </SectionCard>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const Stat = ({ label, value }: { label: string; value: number }) => (
  <View className="min-w-[30%] flex-1 rounded-xl border border-border bg-surface p-3">
    <Text className="text-lg font-bold text-foreground">{value}</Text>
    <Text className="text-[11px] text-muted">{label}</Text>
  </View>
);
