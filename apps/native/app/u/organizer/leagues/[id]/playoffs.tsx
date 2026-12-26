import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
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
import {
  useLeagueStandingsView,
  usePlayoffs,
  useSeedPlayoffs,
} from "@/lib/hooks/use-league-operations";
import {
  DEFAULT_SESSION_TIME,
  formatSessionWhen,
  leagueOpsErrorMessage,
  zonedDateKey,
  zonedDateTimeToIso,
} from "@/lib/league-ops";

const QUALIFIER_OPTIONS = [2, 4, 8, 16, 32] as const;

export default function OrganizerPlayoffsScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const leagueId = id ?? "";

  const league = useLeague(leagueId);
  const playoffsQuery = usePlayoffs(leagueId);
  const standingsQuery = useLeagueStandingsView(leagueId, {
    includeIneligible: true,
  });
  const seedPlayoffs = useSeedPlayoffs(leagueId);

  const timeZone = league.data?.league.timeZone ?? null;
  const divisions = standingsQuery.data?.divisions ?? [];
  const allStandings = standingsQuery.data?.standings ?? [];

  const [qualifiers, setQualifiers] = useState<number>(4);
  const [divisionId, setDivisionId] = useState<string | null>(null);
  const [includeIneligible, setIncludeIneligible] = useState(false);
  const [publish, setPublish] = useState(false);
  const [dateText, setDateText] = useState(() =>
    zonedDateKey(new Date(Date.now() + 7 * 86_400_000).toISOString(), timeZone)
  );
  const dateEditedRef = useRef(false);

  useEffect(() => {
    if (!dateEditedRef.current && league.data?.league.timeZone) {
      setDateText(
        zonedDateKey(
          new Date(Date.now() + 7 * 86_400_000).toISOString(),
          league.data.league.timeZone
        )
      );
    }
  }, [league.data?.league.timeZone]);
  const [timeText, setTimeText] = useState(DEFAULT_SESSION_TIME);
  const [venueIdText, setVenueIdText] = useState("");
  const [status, setStatus] = useState<{
    message: string;
    tone: "error" | "info";
  } | null>(null);

  const filteredStandings = useMemo(() => {
    const byDiv = divisionId
      ? allStandings.filter((s) => s.divisionId === divisionId)
      : allStandings;
    return includeIneligible ? byDiv : byDiv.filter((s) => s.eligible);
  }, [allStandings, divisionId, includeIneligible]);

  const ineligibleCount = useMemo(() => {
    const byDiv = divisionId
      ? allStandings.filter((s) => s.divisionId === divisionId)
      : allStandings;
    return byDiv.filter((s) => !s.eligible).length;
  }, [allStandings, divisionId]);

  const seededPreview = filteredStandings.slice(0, qualifiers);
  const existingPlayoff = playoffsQuery.data?.playoff ?? null;

  const handleSeed = (replaceExisting = false) => {
    const startAt = zonedDateTimeToIso(
      dateText.trim(),
      timeText.trim(),
      timeZone
    );
    if (!startAt) {
      setStatus({
        message: "Enter a valid date (YYYY-MM-DD) and time (HH:MM).",
        tone: "error",
      });
      return;
    }
    const resolvedVenueId =
      venueIdText.trim() || league.data?.league.venueId || undefined;
    if (publish && !resolvedVenueId) {
      setStatus({
        message: "Published playoff brackets require a venue ID.",
        tone: "error",
      });
      return;
    }
    seedPlayoffs.mutate(
      {
        ...(divisionId ? { divisionId } : {}),
        includeIneligible,
        publish,
        qualifiers,
        replaceExisting,
        startAt,
        ...(resolvedVenueId ? { venueId: resolvedVenueId } : {}),
      },
      {
        onError: (err) =>
          setStatus({ message: leagueOpsErrorMessage(err), tone: "error" }),
        onSuccess: (res) => {
          const eventId = res.event?.id;
          setStatus({
            message: "Playoff bracket seeded.",
            tone: "info",
          });
          if (eventId) {
            router.push(`/events/${eventId}/bracket` as never);
          }
        },
      }
    );
  };

  if (league.isLoading || playoffsQuery.isLoading || standingsQuery.isLoading) {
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
      <Stack.Screen options={{ title: "1-Click Playoffs" }} />
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        showsVerticalScrollIndicator={false}
      >
        <StatusLine message={status?.message ?? null} tone={status?.tone} />

        {existingPlayoff ? (
          <SectionCard
            title={existingPlayoff.event.name}
            subtitle={`Status: ${existingPlayoff.event.status} · ${formatSessionWhen(existingPlayoff.event.startsAt, timeZone)}`}
          >
            <View className="gap-2">
              <PrimaryButton
                label="View Playoff Bracket"
                onPress={() =>
                  router.push(
                    `/events/${existingPlayoff.eventId}/bracket` as never
                  )
                }
              />
              <View className="flex-row gap-2">
                <View className="flex-1">
                  <GhostButton
                    label="Manage Event"
                    onPress={() =>
                      router.push(
                        `/u/organizer/tournaments/${existingPlayoff.eventId}` as never
                      )
                    }
                  />
                </View>
                {existingPlayoff.event.status === "draft" ? (
                  <View className="flex-1">
                    <GhostButton
                      label="Re-seed Draft"
                      onPress={() =>
                        Alert.alert(
                          "Replace draft bracket?",
                          "This replaces the draft playoff event with the current standings.",
                          [
                            { style: "cancel", text: "Cancel" },
                            {
                              onPress: () => handleSeed(true),
                              text: "Re-seed",
                            },
                          ]
                        )
                      }
                    />
                  </View>
                ) : null}
              </View>
            </View>
          </SectionCard>
        ) : null}

        <SectionCard
          title="Bracket settings"
          subtitle="Seeds top qualifiers from current standings into a single-elimination bracket."
        >
          <Text className="mb-1.5 text-xs font-semibold text-muted">
            Qualifiers
          </Text>
          <View className="mb-3 flex-row flex-wrap gap-2">
            {QUALIFIER_OPTIONS.map((count) => (
              <Pill
                key={count}
                active={qualifiers === count}
                label={`Top ${count}`}
                onPress={() => setQualifiers(count)}
              />
            ))}
          </View>

          {divisions.length > 0 ? (
            <>
              <Text className="mb-1.5 text-xs font-semibold text-muted">
                Division
              </Text>
              <View className="mb-3 flex-row flex-wrap gap-2">
                <Pill
                  active={divisionId === null}
                  label="All"
                  onPress={() => setDivisionId(null)}
                />
                {divisions.map((div) => (
                  <Pill
                    key={div.id}
                    active={divisionId === div.id}
                    label={div.name}
                    onPress={() => setDivisionId(div.id)}
                  />
                ))}
              </View>
            </>
          ) : null}

          <View className="flex-row gap-2">
            <View className="flex-1">
              <Field
                label="Playoff date (YYYY-MM-DD)"
                onChangeText={(val) => {
                  dateEditedRef.current = true;
                  setDateText(val);
                }}
                placeholder="2027-03-15"
                value={dateText}
              />
            </View>
            <View className="flex-1">
              <Field
                label="Start time (HH:MM)"
                onChangeText={setTimeText}
                placeholder="18:30"
                value={timeText}
              />
            </View>
          </View>

          {!league.data?.league.venueId ? (
            <Field
              autoCapitalize="none"
              label="Venue ID (required only if publishing)"
              onChangeText={setVenueIdText}
              placeholder="Optional for draft"
              value={venueIdText}
            />
          ) : null}

          <View className="mb-3 gap-2">
            <Pressable
              accessibilityRole="switch"
              accessibilityState={{ checked: includeIneligible }}
              onPress={() => setIncludeIneligible((v) => !v)}
              className="flex-row items-center justify-between rounded-xl border border-border bg-background px-3 py-2.5"
            >
              <Text className="text-xs font-semibold text-foreground">
                Include ineligible ({ineligibleCount})
              </Text>
              <Text className="text-xs font-bold text-emerald-400">
                {includeIneligible ? "Yes" : "No"}
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="switch"
              accessibilityState={{ checked: publish }}
              onPress={() => setPublish((v) => !v)}
              className="flex-row items-center justify-between rounded-xl border border-border bg-background px-3 py-2.5"
            >
              <Text className="text-xs font-semibold text-foreground">
                Publish event immediately
              </Text>
              <Text className="text-xs font-bold text-emerald-400">
                {publish ? "Published" : "Draft"}
              </Text>
            </Pressable>
          </View>

          <PrimaryButton
            label="Seed Playoff Bracket"
            loading={seedPlayoffs.isPending}
            onPress={() => handleSeed(false)}
          />
        </SectionCard>

        <SectionCard
          title="Seeded field preview"
          subtitle={`${seededPreview.length} of ${qualifiers} spots filled`}
        >
          {seededPreview.length === 0 ? (
            <EmptyNote>No eligible players or teams yet.</EmptyNote>
          ) : (
            seededPreview.map((row, idx) => (
              <View
                key={row.id}
                className="mb-2 flex-row items-center justify-between rounded-xl border border-border bg-background px-3 py-2.5"
              >
                <Text className="text-xs font-bold text-foreground">
                  #{idx + 1} · {row.displayName}
                </Text>
                <Text className="text-xs text-muted">
                  {row.matchesWon}W–{row.matchesLost}L
                </Text>
              </View>
            ))
          )}
        </SectionCard>
      </ScrollView>
    </SafeAreaView>
  );
}
