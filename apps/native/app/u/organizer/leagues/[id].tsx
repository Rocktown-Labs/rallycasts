import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Share,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AnnouncementsCard } from "@/components/leagues/announcements-card";
import {
  useCancelLeague,
  useLeague,
  useUpdateLeague,
} from "@/lib/hooks/use-leagues";
import {
  LEAGUE_CAPACITY_MAX,
  LEAGUE_CAPACITY_MIN,
  type LeagueVisibility,
  buildLeagueShareUrl,
  formatLeagueRhythm,
  leagueCapacityCopy,
  leagueFormatLabels,
  leagueStatusLabel,
} from "@/lib/league-labels";

export default function OrganizerLeagueDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const leagueId = id ?? "";

  const { data, error, isLoading } = useLeague(leagueId);
  const updateLeague = useUpdateLeague(leagueId);
  const cancelLeague = useCancelLeague(leagueId);

  const [name, setName] = useState("");
  const [locationLabel, setLocationLabel] = useState("");
  const [maxCapacityText, setMaxCapacityText] = useState("");
  const [visibility, setVisibility] = useState<LeagueVisibility>("public");
  const [description, setDescription] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (data?.league) {
      setName(data.league.name);
      setLocationLabel(data.league.locationLabel);
      setMaxCapacityText(String(data.league.maxUnits));
      setVisibility(data.league.visibility);
      setDescription(data.league.description ?? "");
    }
  }, [data?.league]);

  if (isLoading) {
    return (
      <SafeAreaView
        edges={["bottom"]}
        className="flex-1 items-center justify-center bg-background"
      >
        <ActivityIndicator color="#005c23" />
      </SafeAreaView>
    );
  }

  if (error || !data?.league) {
    return (
      <SafeAreaView
        edges={["bottom"]}
        className="flex-1 items-center justify-center bg-background px-6"
      >
        <Ionicons name="lock-closed-outline" size={32} className="text-muted" />
        <Text className="mt-3 text-base font-bold text-foreground">
          {error instanceof Error ? error.message : "League not available"}
        </Text>
        <Pressable
          onPress={() => router.back()}
          className="mt-4 rounded-xl bg-[#005c23] px-5 py-2.5"
        >
          <Text className="text-xs font-bold text-white">Back to Leagues</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  const { counts, league, organization } = data;
  const formatKey = league.sessionFormat ?? "social_rotate";
  const capacity = leagueCapacityCopy({
    matchupType: league.matchupType,
    sessionFormat: league.sessionFormat,
  });
  const rhythm = formatLeagueRhythm(league.dayOfWeek, league.startTime);

  const handleShareJoinLink = async () => {
    try {
      const url = buildLeagueShareUrl(league.id, league.joinCode);
      await Share.share({
        message: `Join ${league.name}: ${url}`,
        url,
      });
    } catch {
      Alert.alert("Share failed", "Could not open the share sheet.");
    }
  };

  const handleSave = () => {
    if (name.trim().length < 2) {
      Alert.alert(
        "Invalid name",
        "Enter a league name (at least 2 characters)."
      );
      return;
    }
    if (locationLabel.trim().length < 1) {
      Alert.alert("Invalid location", "Enter a park or club location.");
      return;
    }
    const parsedCap = Number.parseInt(maxCapacityText, 10);
    if (
      Number.isNaN(parsedCap) ||
      parsedCap < LEAGUE_CAPACITY_MIN ||
      parsedCap > LEAGUE_CAPACITY_MAX
    ) {
      Alert.alert(
        "Invalid capacity",
        `Capacity must be between ${LEAGUE_CAPACITY_MIN} and ${LEAGUE_CAPACITY_MAX} ${capacity.plural}.`
      );
      return;
    }

    updateLeague.mutate(
      {
        description: description.trim() || null,
        locationLabel: locationLabel.trim(),
        maxUnits: parsedCap,
        name: name.trim(),
        visibility,
      },
      {
        onError: (err) => {
          Alert.alert(
            "Save failed",
            err instanceof Error ? err.message : "Could not update league."
          );
        },
        onSuccess: () => {
          setStatusMessage("Saved league settings.");
        },
      }
    );
  };

  const handleCancelLeague = () => {
    Alert.alert(
      "Cancel this league?",
      "Future scheduled sessions will be cancelled. Existing history is preserved.",
      [
        { style: "cancel", text: "Keep league" },
        {
          onPress: () => {
            cancelLeague.mutate(undefined, {
              onError: (err) => {
                Alert.alert(
                  "Cancel failed",
                  err instanceof Error ? err.message : "Could not cancel."
                );
              },
              onSuccess: () => {
                setStatusMessage("League cancelled.");
              },
            });
          },
          style: "destructive",
          text: "Cancel league",
        },
      ]
    );
  };

  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      >
        <View className="flex-row flex-wrap items-center gap-1.5">
          <View className="rounded-md bg-[#005c23] px-2.5 py-1">
            <Text className="text-[11px] font-bold text-white">
              {leagueFormatLabels[formatKey]}
            </Text>
          </View>
          <View className="rounded-md border border-border bg-surface px-2.5 py-1">
            <Text className="text-[11px] font-semibold text-foreground">
              {leagueStatusLabel(league.status)}
            </Text>
          </View>
        </View>

        <Text className="mt-2.5 text-2xl font-black text-foreground">
          {league.name}
        </Text>
        <Text className="mt-0.5 text-xs text-muted">
          {organization?.name ?? "Club"} {rhythm ? `· ${rhythm}` : ""}
        </Text>

        {/* Game-day tools: roster, schedule, check-in, matchups, standings, playoffs */}
        <View className="mt-4 flex-row flex-wrap gap-2">
          {(
            [
              ["Roster", "roster"],
              ["Schedule", "schedule"],
              ["Check-in", "check-in"],
              ["Matchups", "matchups"],
              ["Standings", "standings"],
              ["Playoffs", "playoffs"],
            ] as const
          ).map(([label, segment]) => (
            <Pressable
              key={segment}
              accessibilityRole="button"
              onPress={() =>
                router.push(
                  `/u/organizer/leagues/${league.id}/${segment}` as never
                )
              }
              className="min-w-[30%] flex-1 items-center rounded-xl border border-border bg-surface py-3"
            >
              <Text className="text-xs font-bold text-foreground">{label}</Text>
            </Pressable>
          ))}
        </View>

        <AnnouncementsCard leagueId={leagueId} />

        {/* Quick actions */}
        <View className="my-4 flex-row gap-2.5">
          <Pressable
            onPress={() => void handleShareJoinLink()}
            className="flex-1 flex-row items-center justify-center gap-1.5 rounded-xl bg-[#005c23] py-3"
          >
            <Ionicons name="link-outline" size={16} color="#ffffff" />
            <Text className="text-xs font-bold text-white">
              Share Join Link
            </Text>
          </Pressable>

          <Pressable
            onPress={() => router.push(`/leagues/${league.id}` as never)}
            className="flex-1 flex-row items-center justify-center gap-1.5 rounded-xl border border-border bg-surface py-3"
          >
            <Ionicons name="eye-outline" size={16} className="text-foreground" />
            <Text className="text-xs font-bold text-foreground">
              Public Page
            </Text>
          </Pressable>
        </View>

        {/* Metrics */}
        <View className="mb-5 flex-row gap-2.5">
          <View className="flex-1 rounded-2xl border border-border bg-surface p-3.5">
            <Text className="text-xs text-muted">Roster</Text>
            <Text className="mt-1 text-base font-bold text-foreground">
              {capacity.plural === "teams"
                ? counts.teamsActive
                : counts.rosterActive}
              /{league.maxUnits} {capacity.plural}
            </Text>
          </View>
          <View className="flex-1 rounded-2xl border border-border bg-surface p-3.5">
            <Text className="text-xs text-muted">Sessions</Text>
            <Text className="mt-1 text-base font-bold text-foreground">
              {counts.sessionsCompleted} done · {counts.sessionsScheduled} next
            </Text>
          </View>
        </View>

        {statusMessage ? (
          <View className="mb-4 rounded-xl border border-[#005c23] bg-[#005c23]/15 p-3">
            <Text className="text-xs font-bold text-emerald-400">
              {statusMessage}
            </Text>
          </View>
        ) : null}

        {/* Settings */}
        <View className="gap-3 rounded-2xl border border-border bg-surface p-4">
          <Text className="text-sm font-bold text-foreground">Settings</Text>

          <View>
            <Text className="mb-1 text-xs font-semibold text-muted">Name</Text>
            <TextInput
              value={name}
              onChangeText={setName}
              className="rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground"
            />
          </View>

          <View>
            <Text className="mb-1 text-xs font-semibold text-muted">
              Location
            </Text>
            <TextInput
              value={locationLabel}
              onChangeText={setLocationLabel}
              className="rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground"
            />
          </View>

          <View>
            <Text className="mb-1 text-xs font-semibold text-muted">
              {capacity.label}
            </Text>
            <TextInput
              value={maxCapacityText}
              onChangeText={setMaxCapacityText}
              keyboardType="number-pad"
              className="rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground"
            />
          </View>

          <View>
            <Text className="mb-1.5 text-xs font-semibold text-muted">
              Visibility
            </Text>
            <View className="flex-row gap-2">
              {(["public", "private", "hidden"] as const).map((option) => {
                const selected = visibility === option;
                return (
                  <Pressable
                    key={option}
                    onPress={() => setVisibility(option)}
                    className={`flex-1 items-center rounded-xl border py-2 ${
                      selected
                        ? "border-[#005c23] bg-[#005c23]"
                        : "border-border bg-background"
                    }`}
                  >
                    <Text
                      className={`text-xs font-bold capitalize ${
                        selected ? "text-white" : "text-foreground"
                      }`}
                    >
                      {option}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View>
            <Text className="mb-1 text-xs font-semibold text-muted">
              Description
            </Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              multiline
              numberOfLines={3}
              className="rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground"
            />
          </View>

          <Pressable
            onPress={handleSave}
            disabled={updateLeague.isPending}
            className="mt-1 items-center rounded-xl bg-[#005c23] py-3"
          >
            <Text className="text-xs font-bold text-white">
              {updateLeague.isPending ? "Saving..." : "Save Changes"}
            </Text>
          </Pressable>
        </View>

        {league.status !== "cancelled" ? (
          <Pressable
            onPress={handleCancelLeague}
            disabled={cancelLeague.isPending}
            className="mt-5 items-center rounded-xl border border-red-500/40 bg-red-500/10 py-3"
          >
            <Text className="text-xs font-bold text-red-400">
              Cancel League
            </Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}
