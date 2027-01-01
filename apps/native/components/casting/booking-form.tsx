import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";

import {
  CASTER_HOURLY_CENTS,
  CASTER_MAX_HOURS,
  formatMoney,
  isInsideVenue,
  TOURNAMENT_BLOCK_CENTS,
  TOURNAMENT_BLOCK_HOURS,
  TOURNAMENT_MAX_BLOCKS,
  type CasterPackage,
} from "@/lib/active-mode";
import { authClient } from "@/lib/auth-client";
import {
  castingDayOptions,
  castingNotes,
  castingQuote,
  clampHours,
  clampTournamentBlocks,
  DEFAULT_TIP_PERCENT,
  formatDayChip,
  suggestedTipCents,
  TIP_PERCENTAGES,
  validateLaterStart,
  type CastingMode,
} from "@/lib/casting";
import {
  payForCastingJob,
  useCreateCastingJob,
  useProfile,
  useSearch,
} from "@/lib/hooks";
import { useActiveMode } from "@/lib/hooks/use-active-mode";
import { useDebouncedValue } from "@/lib/hooks/use-debounced-value";

const NUM_PAD_ROWS = [
  ["1", "2", "3"],
  ["4", "5", "6"],
  ["7", "8", "9"],
  ["", "0", "back"],
] as const;

const HOURS_12 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
const MINUTES = [0, 15, 30, 45] as const;

export interface RequestWizardInitial {
  atPark?: boolean;
  venueId?: string;
  venueName?: string;
}

/**
 * 2-Step On-Demand Request Wizard (Wave 1 spec §2, §8, §10, mockups v4).
 * Step 1: Park (auto-detected or Places search), court number pad / "Not sure", Record it | Live stream.
 * Step 2: ASAP | Later, By the hour | Tournament stepper, 15/20/25%/Other tip, closed notes accordion, Pay.
 */
export function CastingBookingForm({ initial }: { initial?: RequestWizardInitial }) {
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const { data: profileData } = useProfile();
  const activeMode = useActiveMode();
  const createJob = useCreateCastingJob();

  const insideVenue = isInsideVenue(activeMode.data) ? activeMode.data?.venue : null;
  const isAtPark = Boolean(initial?.atPark || insideVenue);

  const defaultVenueId = initial?.venueId ?? insideVenue?.id ?? undefined;
  const defaultVenueName =
    initial?.venueName ??
    insideVenue?.name ??
    profileData?.profile?.homeCity ??
    "";

  const [step, setStep] = useState<1 | 2>(1);
  const [venueId, setVenueId] = useState<string | undefined>(defaultVenueId);
  const [place, setPlace] = useState<string>(defaultVenueName);
  const [placeModalOpen, setPlaceModalOpen] = useState(false);
  const [placeQuery, setPlaceQuery] = useState("");
  const debouncedQuery = useDebouncedValue(placeQuery, 250);
  const { data: searchResults, isFetching: searchingPlaces } = useSearch(
    debouncedQuery,
    "parks"
  );

  // Step 1 state
  const [court, setCourt] = useState("");
  const [notSureCourt, setNotSureCourt] = useState(false);
  const [mode, setMode] = useState<CastingMode>("record");

  // Step 2 state
  const [whenMode, setWhenMode] = useState<"asap" | "later">(isAtPark ? "asap" : "later");
  const [now] = useState(() => new Date());
  const days = useMemo(() => castingDayOptions(now, 7), [now]);
  const [dayIndex, setDayIndex] = useState(0);
  const [hour12, setHour12] = useState(9);
  const [minute, setMinute] = useState(0);
  const [ampm, setAmpm] = useState<"AM" | "PM">("AM");

  const [pkg, setPkg] = useState<CasterPackage>("hourly");
  const [hours, setHours] = useState(2);
  const [blocks, setBlocks] = useState(1);

  const [tipChoice, setTipChoice] = useState<number | "other">(DEFAULT_TIP_PERCENT);
  const [customTipText, setCustomTipText] = useState("");
  const [notesOpen, setNotesOpen] = useState(false);
  const [notes, setNotes] = useState("");
  const [paying, setPaying] = useState(false);

  const effectiveHours =
    pkg === "tournament"
      ? clampTournamentBlocks(blocks) * TOURNAMENT_BLOCK_HOURS
      : clampHours(hours);
  const baseQuote = useMemo(
    () => castingQuote(pkg, effectiveHours, 0),
    [effectiveHours, pkg]
  );

  const tipCents = useMemo(() => {
    if (tipChoice === "other") {
      const parsed = Number.parseFloat(customTipText);
      return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) : 0;
    }
    return suggestedTipCents(baseQuote.baseCents, tipChoice);
  }, [baseQuote.baseCents, customTipText, tipChoice]);

  const quote = useMemo(
    () => castingQuote(pkg, effectiveHours, tipCents),
    [effectiveHours, pkg, tipCents]
  );

  const laterDate = useMemo(() => {
    const day = days[dayIndex] ?? days[0]!;
    const d = new Date(day);
    let h24 = hour12 % 12;
    if (ampm === "PM") {
      h24 += 12;
    }
    d.setHours(h24, minute, 0, 0);
    return d;
  }, [ampm, dayIndex, days, hour12, minute]);

  const laterError = whenMode === "later" ? validateLaterStart(laterDate, now) : null;
  const courtLabel = notSureCourt ? "Not sure" : court.trim();

  const pressDigit = (key: string) => {
    if (Platform.OS === "ios") {
      void Haptics.selectionAsync();
    }
    setNotSureCourt(false);
    if (key === "back") {
      setCourt((prev) => prev.slice(0, -1));
      return;
    }
    setCourt((prev) => (prev.length >= 2 ? prev : prev + key));
  };

  const toggleNotSure = () => {
    setNotSureCourt((prev) => !prev);
    setCourt("");
  };

  const goStep2 = () => {
    if (!place.trim()) {
      setPlaceModalOpen(true);
      return;
    }
    setStep(2);
  };

  const submit = async () => {
    if (!session?.user) {
      router.push("/sign-in" as never);
      return;
    }
    if (!place.trim()) {
      Alert.alert("Pick a park", "Choose the park where you're playing.");
      return;
    }
    if (whenMode === "later" && laterError) {
      Alert.alert("Check the time", laterError);
      return;
    }

    const startsAt = whenMode === "asap" ? new Date() : laterDate;
    setPaying(true);
    try {
      const job = await createJob.mutateAsync({
        courtLabel: courtLabel || undefined,
        mode,
        notes: castingNotes({
          court: courtLabel || undefined,
          mode,
          notes,
          place,
          pkg,
          quote,
        }),
        package: pkg,
        priceCents: quote.totalCents,
        requestedHours: quote.hours,
        startsAt,
        tipCents: quote.tipCents,
        venueId,
      });

      if (Platform.OS === "ios") {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }

      if (quote.totalCents > 0) {
        await payForCastingJob(job.id);
      }
      router.replace(`/u/casts/${job.id}` as never);
    } catch (error) {
      Alert.alert(
        "Request could not be sent",
        error instanceof Error ? error.message : "Try again in a moment."
      );
    } finally {
      setPaying(false);
    }
  };

  const summaryCourt = notSureCourt
    ? "Court TBD"
    : court.trim()
      ? `Court ${court.trim()}`
      : "Any court";
  const summaryMode = mode === "live" ? "Live stream" : "Record it";
  const summaryWhen =
    whenMode === "asap"
      ? "ASAP"
      : `${formatDayChip(laterDate, now)} ${laterDate.toLocaleTimeString(undefined, {
          hour: "numeric",
          minute: "2-digit",
        })}`;

  return (
    <View className="flex-1 bg-background">
      {/* Header & 2-step progress bar */}
      <View className="border-b border-border/60 px-4 pb-3 pt-2">
        <View className="flex-row items-center gap-3">
          <Pressable
            accessibilityLabel={step === 2 ? "Back to Step 1" : "Close"}
            accessibilityRole="button"
            className="h-9 w-9 items-center justify-center rounded-full border border-border/70 bg-surface"
            onPress={() => (step === 2 ? setStep(1) : router.back())}
          >
            <Ionicons
              color="#ffffff"
              name={step === 2 ? "chevron-back" : "close"}
              size={20}
            />
          </Pressable>
          <View className="flex-1">
            <Text className="text-base font-bold text-foreground">Get recorded</Text>
            <Text className="text-xs text-muted">
              {step === 1 ? "Step 1 of 2 · Where and what" : "Step 2 of 2 · When"}
            </Text>
          </View>
        </View>
        <View className="mt-3 flex-row gap-2">
          <View className="h-1 flex-1 rounded-full bg-[#005c23]" />
          <View
            className={`h-1 flex-1 rounded-full ${
              step === 2 ? "bg-[#005c23]" : "bg-border/60"
            }`}
          />
        </View>
      </View>

      {step === 1 ? (
        <View className="flex-1 justify-between px-4 pb-4 pt-3">
          <View>
            {/* Park card */}
            <Pressable
              accessibilityRole="button"
              onPress={() => setPlaceModalOpen(true)}
              className="flex-row items-center gap-3 rounded-xl border border-border/60 bg-surface p-3.5"
            >
              <View className="h-10 w-10 items-center justify-center rounded-lg bg-[#005c23]/20">
                <Ionicons color="#10b981" name="location-outline" size={20} />
              </View>
              <View className="flex-1">
                <Text className="text-sm font-bold text-foreground" numberOfLines={1}>
                  {place || "Select a park"}
                </Text>
                <View className="mt-0.5 flex-row items-center gap-1.5">
                  {isAtPark ? (
                    <>
                      <View className="h-2 w-2 rounded-full bg-emerald-400" />
                      <Text className="text-xs text-emerald-400">You're here</Text>
                    </>
                  ) : (
                    <Text className="text-xs text-muted">Tap to search parks</Text>
                  )}
                </View>
              </View>
              <Text className="text-xs font-semibold text-emerald-400">Change</Text>
            </Pressable>

            {/* Court number */}
            <Text className="mb-2 mt-4 text-xs font-bold uppercase tracking-wider text-muted">
              Court number
            </Text>
            <View className="flex-row gap-2.5">
              <View
                className={`h-14 flex-1 justify-center rounded-lg border px-4 ${
                  !notSureCourt
                    ? "border-[#005c23] bg-surface"
                    : "border-border/60 bg-surface"
                }`}
              >
                <Text className="text-xl font-bold text-foreground">
                  {notSureCourt ? "Not sure" : court || "—"}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: notSureCourt }}
                onPress={toggleNotSure}
                className={`h-14 items-center justify-center rounded-lg border px-5 ${
                  notSureCourt
                    ? "border-[#005c23] bg-[#005c23]"
                    : "border-border/60 bg-surface"
                }`}
              >
                <Text
                  className={`text-sm font-semibold ${
                    notSureCourt ? "text-white" : "text-foreground"
                  }`}
                >
                  Not sure
                </Text>
              </Pressable>
            </View>
            <Text className="mt-1.5 text-xs text-muted">
              Your caster will look for you here. You can change it later.
            </Text>

            {/* What do you want? (No subtext underneath per spec §10) */}
            <Text className="mb-2 mt-4 text-xs font-bold uppercase tracking-wider text-muted">
              What do you want?
            </Text>
            <View className="flex-row gap-2.5">
              {(
                [
                  { label: "Record it", value: "record" as const },
                  { label: "Live stream", value: "live" as const },
                ] as const
              ).map((option) => {
                const active = mode === option.value;
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    key={option.value}
                    onPress={() => setMode(option.value)}
                    className={`h-14 flex-1 items-center justify-center rounded-lg border ${
                      active
                        ? "border-[#005c23] bg-[#005c23]"
                        : "border-border/60 bg-surface"
                    }`}
                  >
                    <Text
                      className={`text-sm font-bold ${
                        active ? "text-white" : "text-foreground"
                      }`}
                    >
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View className="gap-3">
            <Pressable
              accessibilityRole="button"
              onPress={goStep2}
              className="h-12 items-center justify-center rounded-lg bg-[#005c23] active:opacity-90"
            >
              <Text className="text-base font-bold text-white">Next</Text>
            </Pressable>

            {/* Court number pad */}
            <View className="gap-2 rounded-xl border border-border/60 bg-surface/60 p-2">
              {NUM_PAD_ROWS.map((row, rowIndex) => (
                // oxlint-disable-next-line no-array-index-key -- Fixed 4x3 keypad rows.
                <View className="flex-row gap-2" key={rowIndex}>
                  {row.map((key) => {
                    if (!key) {
                      return <View className="h-12 flex-1" key="empty" />;
                    }
                    return (
                      <Pressable
                        accessibilityLabel={key === "back" ? "Backspace" : `Court ${key}`}
                        accessibilityRole="button"
                        key={key}
                        onPress={() => pressDigit(key)}
                        className="h-12 flex-1 items-center justify-center rounded-lg border border-border/60 bg-surface active:opacity-75"
                      >
                        {key === "back" ? (
                          <Ionicons color="#ffffff" name="backspace-outline" size={20} />
                        ) : (
                          <Text className="text-lg font-semibold text-foreground">
                            {key}
                          </Text>
                        )}
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>
          </View>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* ASAP | Later */}
          <View className="flex-row gap-2.5">
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: !isAtPark, selected: whenMode === "asap" }}
              disabled={!isAtPark}
              onPress={() => setWhenMode("asap")}
              className={`flex-1 items-center rounded-lg border p-3 ${
                whenMode === "asap"
                  ? "border-[#005c23] bg-[#005c23]"
                  : "border-border/60 bg-surface"
              } ${!isAtPark ? "opacity-45" : ""}`}
            >
              <Text
                className={`text-sm font-bold ${
                  whenMode === "asap" ? "text-white" : "text-foreground"
                }`}
              >
                ASAP
              </Text>
              <Text
                className={`mt-0.5 text-[11px] ${
                  whenMode === "asap" ? "text-gray-200" : "text-muted"
                }`}
              >
                {isAtPark ? "Usually here in 15 min" : "Only at the park"}
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: whenMode === "later" }}
              onPress={() => setWhenMode("later")}
              className={`flex-1 items-center rounded-lg border p-3 ${
                whenMode === "later"
                  ? "border-[#005c23] bg-[#005c23]"
                  : "border-border/60 bg-surface"
              }`}
            >
              <Text
                className={`text-sm font-bold ${
                  whenMode === "later" ? "text-white" : "text-foreground"
                }`}
              >
                Later
              </Text>
              <Text
                className={`mt-0.5 text-[11px] ${
                  whenMode === "later" ? "text-gray-200" : "text-muted"
                }`}
              >
                Pick a day and time
              </Text>
            </Pressable>
          </View>

          {whenMode === "later" ? (
            <View className="mt-3">
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View className="flex-row gap-2">
                  {days.map((day, index) => {
                    const active = index === dayIndex;
                    return (
                      <Pressable
                        key={day.toISOString()}
                        onPress={() => setDayIndex(index)}
                        className={`rounded-full border px-4 py-2 ${
                          active
                            ? "border-[#005c23] bg-[#005c23]"
                            : "border-border/60 bg-surface"
                        }`}
                      >
                        <Text
                          className={`text-xs font-semibold ${
                            active ? "text-white" : "text-foreground"
                          }`}
                        >
                          {formatDayChip(day, now)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>

              {/* Validated time wheel */}
              <View className="mt-3 flex-row gap-2 rounded-xl border border-border/60 bg-surface p-2">
                <ScrollView className="h-28 flex-1" nestedScrollEnabled>
                  {HOURS_12.map((h) => {
                    const active = h === hour12;
                    return (
                      <Pressable
                        key={h}
                        onPress={() => setHour12(h)}
                        className={`items-center rounded-lg py-1.5 ${
                          active ? "bg-[#005c23]" : ""
                        }`}
                      >
                        <Text
                          className={`text-sm font-bold ${
                            active ? "text-white" : "text-muted"
                          }`}
                        >
                          {h}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                <ScrollView className="h-28 flex-1" nestedScrollEnabled>
                  {MINUTES.map((m) => {
                    const active = m === minute;
                    return (
                      <Pressable
                        key={m}
                        onPress={() => setMinute(m)}
                        className={`items-center rounded-lg py-1.5 ${
                          active ? "bg-[#005c23]" : ""
                        }`}
                      >
                        <Text
                          className={`text-sm font-bold ${
                            active ? "text-white" : "text-muted"
                          }`}
                        >
                          {String(m).padStart(2, "0")}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                <View className="flex-1 justify-center gap-1.5">
                  {(["AM", "PM"] as const).map((period) => {
                    const active = period === ampm;
                    return (
                      <Pressable
                        key={period}
                        onPress={() => setAmpm(period)}
                        className={`items-center rounded-lg py-2.5 ${
                          active ? "bg-[#005c23]" : "border border-border/60 bg-background"
                        }`}
                      >
                        <Text
                          className={`text-sm font-bold ${
                            active ? "text-white" : "text-foreground"
                          }`}
                        >
                          {period}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <Text
                className={`mt-2 text-xs font-semibold ${
                  laterError ? "text-red-400" : "text-emerald-400"
                }`}
              >
                {laterError
                  ? laterError
                  : `✓ ${formatDayChip(laterDate, now)}, ${laterDate.toLocaleDateString(
                      undefined,
                      { day: "numeric", month: "short", weekday: "short" }
                    )} · ${laterDate.toLocaleTimeString(undefined, {
                      hour: "numeric",
                      minute: "2-digit",
                    })}`}
              </Text>
            </View>
          ) : null}

          {/* How long? */}
          <Text className="mb-2 mt-5 text-xs font-bold uppercase tracking-wider text-muted">
            How long?
          </Text>
          <View className="flex-row rounded-lg border border-border/60 bg-surface p-1">
            {(
              [
                { label: "By the hour", value: "hourly" as const },
                { label: "Tournament", value: "tournament" as const },
              ] as const
            ).map((option) => {
              const active = pkg === option.value;
              return (
                <Pressable
                  key={option.value}
                  onPress={() => setPkg(option.value)}
                  className={`flex-1 items-center rounded-lg py-2.5 ${
                    active ? "bg-[#005c23]" : ""
                  }`}
                >
                  <Text
                    className={`text-xs font-bold ${
                      active ? "text-white" : "text-muted"
                    }`}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View className="mt-2.5 flex-row items-center justify-between rounded-xl border border-border/60 bg-surface px-4 py-3">
            <Pressable
              accessibilityLabel="Decrease duration"
              accessibilityRole="button"
              onPress={() =>
                pkg === "hourly"
                  ? setHours((h) => Math.max(1, h - 1))
                  : setBlocks((b) => Math.max(1, b - 1))
              }
              className="h-10 w-10 items-center justify-center rounded-lg border border-border/60 bg-background"
            >
              <Text className="text-xl font-bold text-foreground">−</Text>
            </Pressable>
            <View className="items-center">
              <Text className="text-base font-bold text-foreground">
                {pkg === "hourly"
                  ? `${hours} hour${hours === 1 ? "" : "s"}`
                  : `${blocks * TOURNAMENT_BLOCK_HOURS}-hour block${blocks > 1 ? ` (${blocks}x)` : ""}`}
              </Text>
              <Text className="mt-0.5 text-xs text-muted">
                {pkg === "hourly"
                  ? `${formatMoney(CASTER_HOURLY_CENTS)} an hour · ${formatMoney(baseQuote.baseCents)}`
                  : `${formatMoney(TOURNAMENT_BLOCK_CENTS)} per 4h block · ${formatMoney(baseQuote.baseCents)}`}
              </Text>
            </View>
            <Pressable
              accessibilityLabel="Increase duration"
              accessibilityRole="button"
              onPress={() =>
                pkg === "hourly"
                  ? setHours((h) => Math.min(CASTER_MAX_HOURS, h + 1))
                  : setBlocks((b) => Math.min(TOURNAMENT_MAX_BLOCKS, b + 1))
              }
              className="h-10 w-10 items-center justify-center rounded-lg border border-border/60 bg-background"
            >
              <Text className="text-xl font-bold text-foreground">+</Text>
            </Pressable>
          </View>
          <Text className="mt-1.5 text-xs text-muted">
            Running long? Your caster can add an hour on site, you approve it.
          </Text>

          {/* Suggested Tip: 15% / 20% (default) / 25% / Other */}
          <Text className="mb-2 mt-5 text-xs font-bold uppercase tracking-wider text-muted">
            Tip
          </Text>
          <View className="flex-row gap-2">
            {TIP_PERCENTAGES.map((pct) => {
              const active = tipChoice === pct;
              const cents = suggestedTipCents(baseQuote.baseCents, pct);
              return (
                <Pressable
                  key={pct}
                  onPress={() => setTipChoice(pct)}
                  className={`flex-1 items-center rounded-lg border py-2.5 ${
                    active
                      ? "border-[#005c23] bg-[#005c23]"
                      : "border-border/60 bg-surface"
                  }`}
                >
                  <Text
                    className={`text-sm font-bold ${
                      active ? "text-white" : "text-foreground"
                    }`}
                  >
                    {pct}%
                  </Text>
                  <Text
                    className={`text-[11px] ${
                      active ? "text-gray-200" : "text-muted"
                    }`}
                  >
                    {formatMoney(cents)}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              onPress={() => setTipChoice("other")}
              className={`flex-1 items-center justify-center rounded-lg border py-2.5 ${
                tipChoice === "other"
                  ? "border-[#005c23] bg-[#005c23]"
                  : "border-border/60 bg-surface"
              }`}
            >
              <Text
                className={`text-sm font-bold ${
                  tipChoice === "other" ? "text-white" : "text-foreground"
                }`}
              >
                Other
              </Text>
            </Pressable>
          </View>
          {tipChoice === "other" ? (
            <TextInput
              keyboardType="decimal-pad"
              onChangeText={setCustomTipText}
              placeholder="Custom tip in USD (e.g. 15)"
              placeholderTextColor="#71717a"
              value={customTipText}
              className="mt-2 rounded-lg border border-border/60 bg-surface px-3.5 py-2.5 text-sm text-foreground"
            />
          ) : null}

          {/* Summary card */}
          <View className="mt-4 flex-row items-center justify-between rounded-xl border border-border/60 bg-surface p-4">
            <View className="flex-1 pr-3">
              <Text className="text-sm font-bold text-foreground">
                {`${summaryCourt} · ${summaryMode} · ${summaryWhen}`}
              </Text>
              <Text className="mt-0.5 text-xs text-muted">
                {`${place} · ${quote.hours} hr${quote.hours === 1 ? "" : "s"} · ${formatMoney(quote.baseCents)} + ${formatMoney(quote.tipCents)} tip`}
              </Text>
            </View>
            <Text className="text-2xl font-black text-foreground">
              {formatMoney(quote.totalCents)}
            </Text>
          </View>

          {/* Closed notes accordion */}
          <Pressable
            accessibilityRole="button"
            onPress={() => setNotesOpen((v) => !v)}
            className="mt-3 flex-row items-center justify-between rounded-xl border border-border/60 bg-surface px-4 py-3"
          >
            <Text className="text-xs font-semibold text-foreground">
              Notes for your caster (optional)
            </Text>
            <Ionicons
              color="#9ca3af"
              name={notesOpen ? "chevron-up" : "chevron-down"}
              size={16}
            />
          </Pressable>
          {notesOpen ? (
            <TextInput
              multiline
              numberOfLines={3}
              onChangeText={setNotes}
              placeholder="Anything helpful (shirt color, court side, doubles partner)..."
              placeholderTextColor="#71717a"
              value={notes}
              className="mt-2 min-h-20 rounded-lg border border-border/60 bg-surface px-3.5 py-2.5 text-sm text-foreground"
            />
          ) : null}

          {/* Pay button */}
          <Pressable
            accessibilityRole="button"
            disabled={paying || Boolean(laterError)}
            onPress={() => void submit()}
            className={`mt-5 h-12 flex-row items-center justify-center gap-2 rounded-lg bg-[#005c23] active:opacity-90 ${
              paying || laterError ? "opacity-60" : ""
            }`}
          >
            {paying ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text className="text-base font-bold text-white">
                {`Pay ${formatMoney(quote.totalCents)}`}
              </Text>
            )}
          </Pressable>
          <Text className="mt-2 text-center text-[11px] text-muted">
            Held until your video arrives · stay at the park until your caster arrives
          </Text>
        </ScrollView>
      )}

      {/* Park / Places search modal */}
      <Modal
        animationType="slide"
        onRequestClose={() => setPlaceModalOpen(false)}
        presentationStyle="pageSheet"
        visible={placeModalOpen}
      >
        <View className="flex-1 bg-background p-4 pt-6">
          <View className="mb-3 flex-row items-center justify-between">
            <Text className="text-lg font-bold text-foreground">Select a park</Text>
            <Pressable hitSlop={12} onPress={() => setPlaceModalOpen(false)}>
              <Text className="text-sm font-semibold text-emerald-400">Done</Text>
            </Pressable>
          </View>
          <TextInput
            autoFocus
            onChangeText={setPlaceQuery}
            placeholder="Search parks or courts..."
            placeholderTextColor="#71717a"
            value={placeQuery}
            className="rounded-lg border border-border/60 bg-surface px-3.5 py-2.5 text-sm text-foreground"
          />
          <ScrollView className="mt-3" keyboardShouldPersistTaps="handled">
            {searchingPlaces ? <ActivityIndicator className="my-4" color="#10b981" /> : null}
            {(searchResults?.venues ?? []).map((venue) => (
              <Pressable
                key={venue.id}
                onPress={() => {
                  setVenueId(venue.id);
                  setPlace(venue.name);
                  setPlaceModalOpen(false);
                }}
                className="flex-row items-center justify-between border-b border-border/40 py-3"
              >
                <View className="flex-1 pr-3">
                  <Text className="text-sm font-semibold text-foreground">
                    {venue.name}
                  </Text>
                  <Text className="text-xs text-muted">
                    {[venue.city, venue.state].filter(Boolean).join(", ")}
                  </Text>
                </View>
                <Ionicons color="#10b981" name="chevron-forward" size={16} />
              </Pressable>
            ))}
            {placeQuery.trim().length > 1 ? (
              <Pressable
                onPress={() => {
                  setVenueId(undefined);
                  setPlace(placeQuery.trim());
                  setPlaceModalOpen(false);
                }}
                className="mt-3 rounded-lg border border-border/60 bg-surface p-3"
              >
                <Text className="text-sm font-semibold text-foreground">
                  Use "{placeQuery.trim()}"
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}
