import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";

import {
  useCreateLeague,
  useMyManagerOrganizations,
} from "@/lib/hooks/use-leagues";
import {
  LEAGUE_CAPACITY_MAX,
  LEAGUE_CAPACITY_MIN,
  LEAGUE_FORMAT_PRESETS,
  type LeagueContainer,
  type LeagueSessionFormat,
  type LeagueVisibility,
  WEEKDAY_LABELS,
  leagueCapacityCopy,
  leagueFormatLabels,
} from "@/lib/league-labels";
import { formatClockTime } from "@/lib/time-format";

const QUICK_CAPACITIES = [8, 16, 24, 32, 64] as const;

const VISIBILITY_OPTIONS: Array<{
  description: string;
  label: string;
  value: LeagueVisibility;
}> = [
  {
    description: "Listed on Events and your club hub.",
    label: "Public",
    value: "public",
  },
  {
    description: "Only people with your invite link can join.",
    label: "Private",
    value: "private",
  },
  {
    description: "Visible to club owners and admins only.",
    label: "Hidden",
    value: "hidden",
  },
];

export function LeagueWizard() {
  const router = useRouter();
  const {
    data: orgsData,
    error: orgsError,
    isLoading: orgsLoading,
    refetch: refetchOrgs,
  } = useMyManagerOrganizations();
  const createLeague = useCreateLeague();

  const organizations = orgsData?.organizations ?? [];
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [organizationId, setOrganizationId] = useState("");
  const [containerType, setContainerType] = useState<LeagueContainer>("league");
  const [sessionFormat, setSessionFormat] =
    useState<LeagueSessionFormat>("social_rotate");
  const [name, setName] = useState("");
  const [locationLabel, setLocationLabel] = useState("");
  const [dayOfWeek, setDayOfWeek] = useState<number>(2);
  const [startTime, setStartTime] = useState("18:30");
  const [maxCapacityText, setMaxCapacityText] = useState("24");
  const [seasonWeeksText, setSeasonWeeksText] = useState("8");
  const [entryFeeDollars, setEntryFeeDollars] = useState("0");
  const [visibility, setVisibility] = useState<LeagueVisibility>("public");
  const [operationMode, setOperationMode] = useState<"autonomous" | "staffed">(
    "staffed"
  );
  const [matchWindowDaysText, setMatchWindowDaysText] = useState("7");
  const [timeZone, setTimeZone] = useState(() => {
    try {
      return (
        Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Chicago"
      );
    } catch {
      return "America/Chicago";
    }
  });
  const [courtsText, setCourtsText] = useState("Court 1, Court 2, Court 3");
  const [description, setDescription] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!organizationId && organizations.length === 1 && organizations[0]) {
      setOrganizationId(organizations[0].organization.id);
    }
  }, [organizationId, organizations]);

  const selectedOrg = useMemo(
    () =>
      organizations.find((item) => item.organization.id === organizationId)
        ?.organization ?? null,
    [organizationId, organizations]
  );

  const capacityCopy = leagueCapacityCopy({ sessionFormat });

  const handleSelectPreset = (preset: (typeof LEAGUE_FORMAT_PRESETS)[number]) => {
    if (Platform.OS === "ios") {
      Haptics.selectionAsync();
    }
    setErrorMessage(null);
    setContainerType(preset.containerType);
    setSessionFormat(preset.format);
    setMaxCapacityText(String(preset.defaultCapacity));
    if (organizationId) {
      setStep(2);
    }
  };

  const validateStep2 = (): boolean => {
    if (name.trim().length < 2) {
      setErrorMessage("Enter a league name (at least 2 characters).");
      return false;
    }
    if (locationLabel.trim().length < 1) {
      setErrorMessage("Enter a park or club location.");
      return false;
    }
    const parsedCap = Number.parseInt(maxCapacityText, 10);
    if (
      Number.isNaN(parsedCap) ||
      parsedCap < LEAGUE_CAPACITY_MIN ||
      parsedCap > LEAGUE_CAPACITY_MAX
    ) {
      setErrorMessage(
        `Capacity must be between ${LEAGUE_CAPACITY_MIN} and ${LEAGUE_CAPACITY_MAX} ${capacityCopy.plural}.`
      );
      return false;
    }
    if (!/^\d{2}:\d{2}$/u.test(startTime.trim())) {
      setErrorMessage("Start time must be in 24-hour HH:MM format (e.g. 18:30).");
      return false;
    }
    if (containerType === "league") {
      const parsedWeeks = Number.parseInt(seasonWeeksText, 10);
      if (Number.isNaN(parsedWeeks) || parsedWeeks < 1 || parsedWeeks > 52) {
        setErrorMessage("Season weeks must be between 1 and 52.");
        return false;
      }
    }
    const parsedFee = Number.parseFloat(entryFeeDollars || "0");
    if (Number.isNaN(parsedFee) || parsedFee < 0 || parsedFee > 10_000) {
      setErrorMessage("Entry fee must be between $0 and $10,000.");
      return false;
    }
    setErrorMessage(null);
    return true;
  };

  const handleSubmit = () => {
    if (!organizationId) {
      setErrorMessage("Choose a club before creating your league.");
      setStep(1);
      return;
    }
    if (!validateStep2()) {
      return;
    }

    const parsedCap = Number.parseInt(maxCapacityText, 10);
    const parsedWeeks = Number.parseInt(seasonWeeksText, 10);
    const parsedFeeCents = Math.round(
      Number.parseFloat(entryFeeDollars || "0") * 100
    );
    const parsedWindowDays = Number.parseInt(matchWindowDaysText, 10);
    if (
      operationMode === "autonomous" &&
      (Number.isNaN(parsedWindowDays) ||
        parsedWindowDays < 3 ||
        parsedWindowDays > 14)
    ) {
      setErrorMessage("Match window must be between 3 and 14 days.");
      return;
    }
    const trimmedTimeZone = timeZone.trim();
    if (trimmedTimeZone) {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: trimmedTimeZone });
      } catch {
        setErrorMessage("Enter a valid IANA time zone, e.g. America/Chicago.");
        return;
      }
    }
    const courtLabels = courtsText
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0);

    createLeague.mutate(
      {
        containerType,
        ...(courtLabels.length > 0 ? { courtLabels } : {}),
        dayOfWeek,
        ...(description.trim() ? { description: description.trim() } : {}),
        entryFeeCents: parsedFeeCents,
        locationLabel: locationLabel.trim(),
        ...(operationMode === "autonomous"
          ? { matchWindowDays: parsedWindowDays }
          : {}),
        maxUnits: parsedCap,
        name: name.trim(),
        operationMode,
        organizationId,
        ...(containerType === "league" &&
        !Number.isNaN(parsedWeeks) &&
        parsedWeeks >= 1
          ? { seasonWeeks: Math.min(52, parsedWeeks) }
          : {}),
        sessionFormat,
        startTime: startTime.trim(),
        ...(trimmedTimeZone ? { timeZone: trimmedTimeZone } : {}),
        visibility,
      },
      {
        onError: (err) => {
          setErrorMessage(
            err instanceof Error ? err.message : "Could not create league."
          );
        },
        onSuccess: (res) => {
          if (Platform.OS === "ios") {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          }
          router.replace(`/u/organizer/leagues/${res.league.id}` as never);
        },
      }
    );
  };

  if (orgsLoading) {
    return (
      <View className="flex-1 items-center justify-center py-16">
        <ActivityIndicator color="#005c23" />
        <Text className="mt-3 text-xs text-muted">Loading your clubs...</Text>
      </View>
    );
  }

  if (orgsError) {
    return (
      <View className="m-4 rounded-2xl border border-red-500/40 bg-red-500/10 p-5">
        <Text className="text-base font-bold text-foreground">
          Could not load your clubs
        </Text>
        <Text className="mt-1.5 text-xs text-muted">
          {orgsError instanceof Error
            ? orgsError.message
            : "Please check your connection and try again."}
        </Text>
        <Pressable
          onPress={() => void refetchOrgs()}
          className="mt-4 self-start rounded-xl bg-[#005c23] px-4 py-2.5"
        >
          <Text className="text-xs font-bold text-white">Retry</Text>
        </Pressable>
      </View>
    );
  }

  if (organizations.length === 0) {
    return (
      <View className="m-4 rounded-2xl border border-border bg-surface p-5">
        <View className="flex-row items-center gap-2">
          <Ionicons name="shield-outline" size={20} color="#10b981" />
          <Text className="text-base font-bold text-foreground">
            Club owner or admin required
          </Text>
        </View>
        <Text className="mt-2 text-sm leading-relaxed text-muted">
          Every league and ladder on RallyCasts belongs to a club. You need to
          be an owner or admin of a club before creating one.
        </Text>
      </View>
    );
  }

  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
    >
      {/* Step indicator */}
      <View className="mb-5 flex-row gap-2">
        {[1, 2, 3].map((idx) => {
          const isCurrent = step === idx;
          const isDone = step > idx;
          return (
            <Pressable
              key={idx}
              onPress={() => {
                if (idx < step) {
                  setStep(idx as 1 | 2 | 3);
                }
              }}
              className={`flex-1 rounded-xl border px-3 py-2 ${
                isCurrent
                  ? "border-[#005c23] bg-[#005c23]"
                  : isDone
                    ? "border-[#005c23]/60 bg-surface"
                    : "border-border bg-surface"
              }`}
            >
              <Text
                className={`text-[11px] font-bold ${
                  isCurrent ? "text-white" : "text-muted"
                }`}
              >
                Step {idx}
              </Text>
              <Text
                className={`text-xs font-semibold ${
                  isCurrent ? "text-white" : "text-foreground"
                }`}
              >
                {idx === 1 ? "Club & format" : idx === 2 ? "Play & size" : "Publish"}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {errorMessage ? (
        <View className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 p-3">
          <Text className="text-xs font-semibold text-red-400">
            {errorMessage}
          </Text>
        </View>
      ) : null}

      {step === 1 ? (
        <View className="gap-4">
          <View className="rounded-2xl border border-border bg-surface p-4">
            <Text className="text-xs font-bold uppercase tracking-wider text-muted">
              Hosted by (required)
            </Text>
            <Text className="mt-1 text-xs text-muted">
              {organizations.length === 1
                ? "Leagues belong to your club — this defaults to your club."
                : "Choose which club hosts this league or ladder."}
            </Text>

            <View className="mt-3 gap-2">
              {organizations.map(({ organization: org, role }) => {
                const selected = organizationId === org.id;
                return (
                  <Pressable
                    key={org.id}
                    onPress={() => setOrganizationId(org.id)}
                    className={`flex-row items-center justify-between rounded-xl border p-3 ${
                      selected
                        ? "border-[#005c23] bg-[#005c23]/15"
                        : "border-border bg-background"
                    }`}
                  >
                    <View>
                      <Text className="text-sm font-bold text-foreground">
                        {org.name}
                      </Text>
                      <Text className="text-[11px] text-muted capitalize">
                        {role}
                      </Text>
                    </View>
                    {selected ? (
                      <Ionicons name="checkmark-circle" size={18} color="#10b981" />
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View className="gap-2.5">
            <Text className="text-xs font-bold uppercase tracking-wider text-muted">
              Choose a format
            </Text>
            {LEAGUE_FORMAT_PRESETS.map((preset) => {
              const selected = sessionFormat === preset.format;
              return (
                <Pressable
                  key={preset.format}
                  onPress={() => handleSelectPreset(preset)}
                  className={`rounded-2xl border p-4 active:opacity-90 ${
                    selected
                      ? "border-[#005c23] bg-[#005c23]/15"
                      : "border-border bg-surface"
                  }`}
                >
                  <View className="flex-row items-center justify-between">
                    <Text className="text-base font-bold text-foreground">
                      {preset.label}
                    </Text>
                    <View className="rounded-md bg-[#005c23] px-2 py-0.5">
                      <Text className="text-[10px] font-bold text-white uppercase">
                        {preset.containerType}
                      </Text>
                    </View>
                  </View>
                  <Text className="mt-1 text-xs font-medium text-foreground">
                    {preset.description}
                  </Text>
                  <Text className="mt-1.5 text-xs leading-relaxed text-muted">
                    {preset.howItWorks}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Pressable
            onPress={() => {
              if (!organizationId) {
                setErrorMessage("Select a club to continue.");
                return;
              }
              setErrorMessage(null);
              setStep(2);
            }}
            className="mt-2 items-center rounded-xl bg-[#005c23] py-3.5 active:opacity-90"
          >
            <Text className="text-sm font-bold text-white">Continue</Text>
          </Pressable>
        </View>
      ) : null}

      {step === 2 ? (
        <View className="gap-4">
          <View className="rounded-2xl border border-border bg-surface p-4 gap-3">
            <View>
              <Text className="mb-1.5 text-xs font-bold text-foreground">
                League name
              </Text>
              <TextInput
                value={name}
                onChangeText={setName}
                placeholder="Tuesday Night Social Rotate"
                placeholderTextColor="#71717a"
                className="rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground"
              />
            </View>

            <View>
              <Text className="mb-1.5 text-xs font-bold text-foreground">
                Park or club location
              </Text>
              <TextInput
                value={locationLabel}
                onChangeText={setLocationLabel}
                placeholder="Kanis Park · Little Rock, AR"
                placeholderTextColor="#71717a"
                className="rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground"
              />
            </View>

            <View>
              <Text className="mb-1.5 text-xs font-bold text-foreground">
                Weekly night
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View className="flex-row gap-1.5">
                  {WEEKDAY_LABELS.map((day, index) => {
                    const selected = dayOfWeek === index;
                    return (
                      <Pressable
                        key={day}
                        onPress={() => setDayOfWeek(index)}
                        className={`rounded-lg border px-3 py-1.5 ${
                          selected
                            ? "border-[#005c23] bg-[#005c23]"
                            : "border-border bg-background"
                        }`}
                      >
                        <Text
                          className={`text-xs font-semibold ${
                            selected ? "text-white" : "text-foreground"
                          }`}
                        >
                          {day.slice(0, 3)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>
            </View>

            <View className="flex-row gap-3">
              <View className="flex-1">
                <Text className="mb-1.5 text-xs font-bold text-foreground">
                  Start time (24h)
                </Text>
                <TextInput
                  value={startTime}
                  onChangeText={setStartTime}
                  placeholder="18:30"
                  placeholderTextColor="#71717a"
                  className="rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground"
                />
              </View>

              {containerType === "league" ? (
                <View className="flex-1">
                  <Text className="mb-1.5 text-xs font-bold text-foreground">
                    Season weeks
                  </Text>
                  <TextInput
                    value={seasonWeeksText}
                    onChangeText={setSeasonWeeksText}
                    keyboardType="number-pad"
                    placeholder="8"
                    placeholderTextColor="#71717a"
                    className="rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground"
                  />
                </View>
              ) : null}
            </View>

            <View>
              <Text className="mb-1.5 text-xs font-bold text-foreground">
                {capacityCopy.label}
              </Text>
              <View className="mb-2 flex-row flex-wrap gap-1.5">
                {QUICK_CAPACITIES.map((cap) => {
                  const selected = maxCapacityText === String(cap);
                  return (
                    <Pressable
                      key={cap}
                      onPress={() => setMaxCapacityText(String(cap))}
                      className={`rounded-lg border px-2.5 py-1 ${
                        selected
                          ? "border-[#005c23] bg-[#005c23]"
                          : "border-border bg-background"
                      }`}
                    >
                      <Text
                        className={`text-xs font-semibold ${
                          selected ? "text-white" : "text-foreground"
                        }`}
                      >
                        {cap} {capacityCopy.plural}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <TextInput
                value={maxCapacityText}
                onChangeText={setMaxCapacityText}
                keyboardType="number-pad"
                placeholder="24"
                placeholderTextColor="#71717a"
                className="rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground"
              />
            </View>

            <View>
              <Text className="mb-1.5 text-xs font-bold text-foreground">
                Entry fee ($ USD, 0 for free)
              </Text>
              <TextInput
                value={entryFeeDollars}
                onChangeText={setEntryFeeDollars}
                keyboardType="decimal-pad"
                placeholder="0"
                placeholderTextColor="#71717a"
                className="rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground"
              />
            </View>
          </View>

          <View className="flex-row gap-3">
            <Pressable
              onPress={() => setStep(1)}
              className="flex-1 items-center rounded-xl border border-border bg-surface py-3.5"
            >
              <Text className="text-sm font-bold text-foreground">Back</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                if (validateStep2()) {
                  setStep(3);
                }
              }}
              className="flex-2 items-center rounded-xl bg-[#005c23] py-3.5 px-6"
            >
              <Text className="text-sm font-bold text-white">Continue</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {step === 3 ? (
        <View className="gap-4">
          <View className="rounded-2xl border border-border bg-surface p-4 gap-3">
            <Text className="text-xs font-bold uppercase tracking-wider text-muted">
              Mode & schedule window
            </Text>
            <Pressable
              accessibilityRole="switch"
              accessibilityState={{ checked: operationMode === "autonomous" }}
              onPress={() =>
                setOperationMode((prev) =>
                  prev === "autonomous" ? "staffed" : "autonomous"
                )
              }
              className={`rounded-xl border p-3 ${
                operationMode === "autonomous"
                  ? "border-[#005c23] bg-[#005c23]/15"
                  : "border-border bg-background"
              }`}
            >
              <View className="flex-row items-center justify-between">
                <Text className="text-sm font-bold text-foreground">
                  Hands-off (autonomous)
                </Text>
                <Text
                  className={`text-xs font-bold ${
                    operationMode === "autonomous"
                      ? "text-emerald-400"
                      : "text-muted"
                  }`}
                >
                  {operationMode === "autonomous" ? "On" : "Off"}
                </Text>
              </View>
              <Text className="mt-0.5 text-xs text-muted">
                Starts automatically once full; weekly windows then auto-open
                with player scheduling, scoring, and reminders.
              </Text>
            </Pressable>

            <View>
              <Text className="mb-1.5 text-xs font-bold text-foreground">
                Time zone (IANA)
              </Text>
              <TextInput
                value={timeZone}
                onChangeText={setTimeZone}
                autoCapitalize="none"
                placeholder="America/Chicago"
                placeholderTextColor="#71717a"
                className="rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground"
              />
            </View>

            {operationMode === "autonomous" ? (
              <View>
                <Text className="mb-1.5 text-xs font-bold text-foreground">
                  Match window (3–14 days)
                </Text>
                <TextInput
                  value={matchWindowDaysText}
                  onChangeText={setMatchWindowDaysText}
                  keyboardType="number-pad"
                  placeholder="7"
                  placeholderTextColor="#71717a"
                  className="rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground"
                />
              </View>
            ) : null}

            <Text className="mt-1 text-xs font-bold uppercase tracking-wider text-muted">
              Visibility
            </Text>
            <View className="gap-2">
              {VISIBILITY_OPTIONS.map((option) => {
                const selected = visibility === option.value;
                return (
                  <Pressable
                    key={option.value}
                    onPress={() => setVisibility(option.value)}
                    className={`rounded-xl border p-3 ${
                      selected
                        ? "border-[#005c23] bg-[#005c23]/15"
                        : "border-border bg-background"
                    }`}
                  >
                    <Text className="text-sm font-bold text-foreground">
                      {option.label}
                    </Text>
                    <Text className="mt-0.5 text-xs text-muted">
                      {option.description}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View>
              <Text className="mb-1.5 text-xs font-bold text-foreground">
                Courts (comma separated)
              </Text>
              <TextInput
                value={courtsText}
                onChangeText={setCourtsText}
                placeholder="Court 1, Court 2, Court 3"
                placeholderTextColor="#71717a"
                className="rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground"
              />
            </View>

            <View>
              <Text className="mb-1.5 text-xs font-bold text-foreground">
                Description (optional)
              </Text>
              <TextInput
                value={description}
                onChangeText={setDescription}
                multiline
                numberOfLines={3}
                placeholder="Share skill range, check-in notes, or ball type."
                placeholderTextColor="#71717a"
                className="rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground"
              />
            </View>
          </View>

          <View className="rounded-2xl border border-border bg-surface p-4 gap-1.5">
            <Text className="text-xs font-bold uppercase tracking-wider text-muted">
              Summary
            </Text>
            <Text className="text-sm font-bold text-foreground">{name}</Text>
            <Text className="text-xs text-muted">
              Club: {selectedOrg?.name ?? "Selected club"}
            </Text>
            <Text className="text-xs text-muted">
              Format: {leagueFormatLabels[sessionFormat]} · {maxCapacityText}{" "}
              {capacityCopy.plural}
            </Text>
            <Text className="text-xs text-muted">
              When: {WEEKDAY_LABELS[dayOfWeek]}s at {formatClockTime(startTime) ?? startTime} · {locationLabel}
            </Text>
          </View>

          <View className="flex-row gap-3">
            <Pressable
              onPress={() => setStep(2)}
              className="flex-1 items-center rounded-xl border border-border bg-surface py-3.5"
            >
              <Text className="text-sm font-bold text-foreground">Back</Text>
            </Pressable>
            <Pressable
              onPress={handleSubmit}
              disabled={createLeague.isPending}
              className="flex-2 flex-row items-center justify-center gap-2 rounded-xl bg-[#005c23] py-3.5 px-6"
            >
              {createLeague.isPending ? (
                <ActivityIndicator color="#ffffff" size="small" />
              ) : null}
              <Text className="text-sm font-bold text-white">
                {containerType === "ladder" ? "Create Ladder" : "Create League"}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </ScrollView>
  );
}
