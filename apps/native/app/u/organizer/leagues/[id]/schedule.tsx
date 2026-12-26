import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import {
  EmptyNote,
  Field,
  GhostButton,
  Pill,
  PrimaryButton,
  SectionCard,
  StatusLine,
} from "@/components/leagues/ops-ui";
import { useLeague } from "@/lib/hooks/use-leagues";
import { buildCalendarUrl } from "@/lib/league-wave5-api";
import {
  type CreateSessionInput,
  type GenerateSessionsInput,
  type LeagueSession,
  useCreateSession,
  useDeleteSession,
  useEndSession,
  useGenerateSessions,
  useLeagueSessions,
  useStartSession,
  useUpdateSession,
} from "@/lib/hooks/use-league-operations";
import {
  DEFAULT_SESSION_TIME,
  type GenerateForm,
  type SessionForm,
  buildGenerateBody,
  buildSessionBody,
  formatSessionWhen,
  groupSessionsByMonth,
  isLeagueApiCode,
  leagueOpsErrorMessage,
  nextWeekdayKey,
  sessionActions,
  sessionStatusLabel,
  shortZoneName,
} from "@/lib/league-ops";

const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function OrganizerScheduleScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const leagueId = id ?? "";

  const league = useLeague(leagueId);
  const sessions = useLeagueSessions(leagueId);
  const generate = useGenerateSessions(leagueId);
  const createOne = useCreateSession(leagueId);
  const updateSession = useUpdateSession(leagueId);
  const deleteSession = useDeleteSession(leagueId);
  const startSession = useStartSession(leagueId);
  const endSession = useEndSession(leagueId);

  const timeZone = league.data?.league.timeZone ?? null;
  const leagueDay = league.data?.league.dayOfWeek ?? 2;
  const leagueStartTime = league.data?.league.startTime ?? DEFAULT_SESSION_TIME;

  const [dayOfWeek, setDayOfWeek] = useState<number | null>(null);
  const effectiveDay = dayOfWeek ?? leagueDay;
  const [genForm, setGenForm] = useState<{ count: string; firstDate: string; skipDates: string; startTime: string }>({
    count: "8",
    firstDate: "",
    skipDates: "",
    startTime: "",
  });
  const [oneForm, setOneForm] = useState<SessionForm>({ date: "", time: "", title: "" });
  const [status, setStatus] = useState<{ message: string; tone: "error" | "info" } | null>(null);

  const list = sessions.data?.sessions ?? [];
  const groups = useMemo(() => groupSessionsByMonth(list, timeZone), [list, timeZone]);
  const zone = shortZoneName(timeZone);

  const fail = (err: unknown) => setStatus({ message: leagueOpsErrorMessage(err), tone: "error" });
  const ok = (message: string) => setStatus({ message, tone: "info" });

  const firstDateValue = genForm.firstDate || nextWeekdayKey(new Date(), effectiveDay, timeZone);
  const startTimeValue = genForm.startTime || leagueStartTime || DEFAULT_SESSION_TIME;

  const submitGenerate = () => {
    const form: GenerateForm = {
      count: genForm.count,
      dayOfWeek: effectiveDay,
      firstDate: firstDateValue,
      skipDates: genForm.skipDates,
      startTime: startTimeValue,
    };
    const body = buildGenerateBody(form, timeZone);
    if (typeof body === "string") {
      setStatus({ message: body, tone: "error" });
      return;
    }
    generate.mutate(body as GenerateSessionsInput, {
      onError: fail,
      onSuccess: (result) => {
        const skipped = result.skipped.length;
        ok(
          skipped > 0
            ? `Added ${result.sessions.length} sessions. Skipped ${skipped} that already exist.`
            : `Added ${result.sessions.length} sessions.`
        );
      },
    });
  };

  const submitOne = () => {
    const body = buildSessionBody(oneForm, timeZone);
    if (typeof body === "string") {
      setStatus({ message: body, tone: "error" });
      return;
    }
    createOne.mutate(body as CreateSessionInput, {
      onError: fail,
      onSuccess: () => {
        setOneForm({ date: "", time: "", title: "" });
        ok("Session added.");
      },
    });
  };

  const runEnd = (session: LeagueSession, force: boolean) =>
    endSession.mutate(
      { force, sessionId: session.id },
      {
        onError: (err) => {
          if (!force && isLeagueApiCode(err, "SESSION_HAS_PENDING_MATCHUPS")) {
            Alert.alert("Some matches need scores", leagueOpsErrorMessage(err), [
              { style: "cancel", text: "Keep open" },
              { onPress: () => runEnd(session, true), style: "destructive", text: "End anyway" },
            ]);
            return;
          }
          fail(err);
        },
        onSuccess: () => ok("Session ended."),
      }
    );

  const confirmDelete = (session: LeagueSession) =>
    Alert.alert("Delete session?", `Session ${session.sessionNumber} will be removed.`, [
      { style: "cancel", text: "Keep" },
      {
        onPress: () => deleteSession.mutate(session.id, { onError: fail, onSuccess: () => ok("Session deleted.") }),
        style: "destructive",
        text: "Delete",
      },
    ]);

  if (league.isLoading || sessions.isLoading) {
    return (
      <SafeAreaView edges={["bottom"]} className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator color="#005c23" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <Stack.Screen options={{ title: "Schedule" }} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }} showsVerticalScrollIndicator={false}>
        <StatusLine message={status?.message ?? null} tone={status?.tone} />
        <View className="mb-4">
          <GhostButton
            label="Open calendar file (.ics)"
            onPress={() =>
              Linking.openURL(
                buildCalendarUrl(leagueId, league.data?.league.joinCode)
              ).catch(() =>
                Alert.alert("Could not open calendar", "Please try again.")
              )
            }
          />
        </View>

        <SectionCard title="Generate sessions" subtitle={`Builds a weekly series in league time (${zone}).`}>
          <Text className="mb-1 text-xs font-semibold text-muted">Weekday</Text>
          <View className="mb-3 flex-row flex-wrap gap-2">
            {DAY_LABELS.map((label, index) => (
              <Pill key={label} active={effectiveDay === index} label={label} onPress={() => { setDayOfWeek(index); setGenForm((f) => ({ ...f, firstDate: "" })); }} />
            ))}
          </View>
          <View className="flex-row gap-2">
            <View className="flex-1">
              <Field keyboardType="number-pad" label="How many" onChangeText={(count) => setGenForm((f) => ({ ...f, count }))} value={genForm.count} />
            </View>
            <View className="flex-1">
              <Field label="Start time" onChangeText={(startTime) => setGenForm((f) => ({ ...f, startTime }))} placeholder="HH:MM" value={startTimeValue} />
            </View>
          </View>
          <Field label="First date" onChangeText={(firstDate) => setGenForm((f) => ({ ...f, firstDate }))} placeholder="YYYY-MM-DD" value={firstDateValue} />
          <Field autoCapitalize="none" label="Skip dates (optional)" onChangeText={(skipDates) => setGenForm((f) => ({ ...f, skipDates }))} placeholder="2027-02-16, 2027-03-02" value={genForm.skipDates} />
          <PrimaryButton label="Generate sessions" loading={generate.isPending} onPress={submitGenerate} />
        </SectionCard>

        <SectionCard title="Add one session" subtitle="For a one-off night.">
          <Field label="Date" onChangeText={(date) => setOneForm((f) => ({ ...f, date }))} placeholder="YYYY-MM-DD" value={oneForm.date} />
          <Field label="Start time" onChangeText={(time) => setOneForm((f) => ({ ...f, time }))} placeholder="HH:MM" value={oneForm.time} />
          <Field label="Title (optional)" onChangeText={(title) => setOneForm((f) => ({ ...f, title }))} value={oneForm.title} />
          <PrimaryButton label="Add session" loading={createOne.isPending} onPress={submitOne} />
        </SectionCard>

        <SectionCard title="Sessions" subtitle="Start a night, open check-in or end it from here.">
          {list.length === 0 ? <EmptyNote>No sessions yet. Generate a series above.</EmptyNote> : null}
          {groups.map((group) => (
            <View key={group.label} className="mb-2">
              <Text className="mb-2 mt-1 text-xs font-bold uppercase text-muted">{group.label}</Text>
              {group.sessions.map((session) => {
                const actions = sessionActions(session.status);
                return (
                  <View key={session.id} className="mb-2 rounded-xl border border-border bg-background p-3">
                    <View className="flex-row items-center justify-between">
                      <Text className="flex-1 text-sm font-semibold text-foreground">
                        {session.title || `Session ${session.sessionNumber}`}
                      </Text>
                      <Text className="text-[11px] font-semibold text-muted">{sessionStatusLabel(session.status)}</Text>
                    </View>
                    <Text className="mt-1 text-xs text-muted">{formatSessionWhen(session.scheduledAt, timeZone)}</Text>
                    <Text className="text-xs text-muted">Checked in: {session.checkedInCount}</Text>
                    <View className="mt-2 flex-row flex-wrap gap-2">
                      {actions.canOpenCheckIn || actions.canStart || actions.canEnd ? (
                        <View className="w-[48%]">
                          <GhostButton label="Check-in desk" onPress={() => router.push({ pathname: "/u/organizer/leagues/[id]/check-in", params: { id: leagueId, sessionId: session.id } })} />
                        </View>
                      ) : null}
                      {actions.canStart ? (
                        <View className="w-[48%]">
                          <GhostButton label="Start" disabled={startSession.isPending} onPress={() => startSession.mutate(session.id, { onError: fail, onSuccess: () => ok("Session started.") })} />
                        </View>
                      ) : null}
                      {actions.canEnd ? (
                        <View className="w-[48%]">
                          <GhostButton label="End session" disabled={endSession.isPending} onPress={() => runEnd(session, false)} />
                        </View>
                      ) : null}
                      {actions.canCancel ? (
                        <View className="w-[48%]">
                          <GhostButton destructive label="Cancel" disabled={updateSession.isPending} onPress={() => updateSession.mutate({ json: { status: "cancelled" }, sessionId: session.id }, { onError: fail, onSuccess: () => ok("Session cancelled.") })} />
                        </View>
                      ) : null}
                      {actions.canDelete ? (
                        <View className="w-[48%]">
                          <GhostButton destructive label="Delete" disabled={deleteSession.isPending} onPress={() => confirmDelete(session)} />
                        </View>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </View>
          ))}
        </SectionCard>
      </ScrollView>
    </SafeAreaView>
  );
}
