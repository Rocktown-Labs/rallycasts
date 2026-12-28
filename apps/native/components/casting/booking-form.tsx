import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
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
  TOURNAMENT_BLOCK_CENTS,
  TOURNAMENT_BLOCK_HOURS,
  TOURNAMENT_BLOCK_SAVINGS_CENTS,
  type CasterPackage,
} from "@/lib/active-mode";
import { authClient } from "@/lib/auth-client";
import {
  atMinute,
  castingDayOptions,
  castingNotes,
  castingQuote,
  castingTimeSlots,
  clampHours,
  formatDayChip,
  formatSlot,
  TIP_OPTIONS_CENTS,
} from "@/lib/casting";
import type { CasterData } from "@/lib/demo-data";
import { payForCastingJob, useCreateCastingJob, useProfile } from "@/lib/hooks";

const inputClass =
  "rounded-lg border border-border/60 bg-background px-3.5 py-2.5 text-sm text-foreground";

function Chip({
  active,
  label,
  onPress,
}: {
  active: boolean;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      className={`rounded-full border px-3.5 py-2 active:opacity-80 ${
        active ? "border-[#005c23] bg-[#005c23]" : "border-border/60 bg-surface"
      }`}
    >
      <Text
        className={`text-xs font-semibold ${active ? "text-white" : "text-foreground"}`}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function SectionLabel({ children }: { children: string }) {
  return (
    <Text className="mb-2 mt-5 text-xs font-bold uppercase tracking-wider text-muted">
      {children}
    </Text>
  );
}

/**
 * Book a caster: the same request the web form at /u/casts/new sends.
 * The job is created, then Stripe Checkout opens right away, because only
 * paid requests are dispatched to casters.
 */
export function CastingBookingForm({ caster }: { caster?: CasterData | null }) {
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const { data: profileData } = useProfile();
  const createJob = useCreateCastingJob();
  const [now] = useState(() => new Date());
  const days = useMemo(() => castingDayOptions(now), [now]);

  const [pkg, setPkg] = useState<CasterPackage>("hourly");
  const [hours, setHours] = useState(1);
  const [dayIndex, setDayIndex] = useState(0);
  const [minute, setMinute] = useState<number | null>(null);
  const [place, setPlace] = useState<string | null>(null);
  const [court, setCourt] = useState("");
  const [notes, setNotes] = useState("");
  const [tipCents, setTipCents] = useState<number>(500);
  const [paying, setPaying] = useState(false);

  const day = days[dayIndex] ?? days[0];
  const slots = useMemo(() => castingTimeSlots(day, now), [day, now]);
  const placeValue = place ?? profileData?.profile?.homeCourtName ?? "";
  const quote = castingQuote(pkg, hours, tipCents);
  const busy = createJob.isPending || paying;

  if (!session?.user) {
    return (
      <View className="m-4 rounded-xl border border-border/60 bg-surface p-5">
        <Text className="text-base font-bold text-foreground">
          Sign in to book a caster
        </Text>
        <Text className="mt-1 text-sm text-muted">
          Requests are paid up front and tied to your account.
        </Text>
        <Pressable
          onPress={() => router.push("/sign-in" as never)}
          className="mt-4 items-center rounded-lg bg-[#005c23] py-3 active:opacity-90"
        >
          <Text className="text-sm font-bold text-white">Sign in</Text>
        </Pressable>
      </View>
    );
  }

  const submit = async () => {
    if (minute === null || !slots.includes(minute)) {
      Alert.alert("Pick a start time", "Choose when the match starts.");
      return;
    }
    if (!placeValue.trim()) {
      Alert.alert("Add the park", "Tell the caster where to go.");
      return;
    }
    if (Platform.OS === "ios") {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }
    try {
      const job = await createJob.mutateAsync({
        notes: castingNotes({
          casterName: caster?.displayName,
          court,
          notes,
          pkg,
          place: placeValue,
          quote,
        }),
        package: pkg,
        priceCents: quote.totalCents,
        requestedHours: quote.hours,
        startsAt: atMinute(day, minute),
      });
      setPaying(true);
      try {
        await payForCastingJob(job.id);
      } catch (error) {
        Alert.alert(
          "Request saved",
          error instanceof Error
            ? `${error.message} You can pay from Casting requests.`
            : "Pay from Casting requests to dispatch it."
        );
      }
      router.replace("/u/casts" as never);
    } catch (error) {
      Alert.alert(
        "Could not create the request",
        error instanceof Error ? error.message : "Try again in a moment."
      );
    } finally {
      setPaying(false);
    }
  };

  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
    >
      <SectionLabel>Package</SectionLabel>
      <View className="gap-2.5">
        <Pressable
          onPress={() => setPkg("hourly")}
          className={`rounded-xl border p-4 ${pkg === "hourly" ? "border-[#005c23] bg-[#005c23]/15" : "border-border/60 bg-surface"}`}
        >
          <Text className="text-sm font-bold text-foreground">By the hour</Text>
          <Text className="mt-0.5 text-xs text-muted">
            {formatMoney(CASTER_HOURLY_CENTS)} an hour, 1 to {CASTER_MAX_HOURS} hours
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setPkg("tournament")}
          className={`rounded-xl border p-4 ${pkg === "tournament" ? "border-[#005c23] bg-[#005c23]/15" : "border-border/60 bg-surface"}`}
        >
          <Text className="text-sm font-bold text-foreground">Tournament block</Text>
          <Text className="mt-0.5 text-xs text-muted">
            {TOURNAMENT_BLOCK_HOURS} hours for {formatMoney(TOURNAMENT_BLOCK_CENTS)} (save{" "}
            {formatMoney(TOURNAMENT_BLOCK_SAVINGS_CENTS)})
          </Text>
        </Pressable>
      </View>

      {pkg === "hourly" ? (
        <View className="mt-3 flex-row items-center justify-between rounded-xl border border-border/60 bg-surface p-3">
          <Text className="text-sm font-semibold text-foreground">Hours</Text>
          <View className="flex-row items-center gap-3">
            <Pressable
              accessibilityLabel="Fewer hours"
              disabled={hours <= 1}
              onPress={() => setHours((value) => clampHours(value - 1))}
              className="size-9 items-center justify-center rounded-lg border border-border/60 active:opacity-80"
            >
              <Ionicons name="remove" size={18} color={hours <= 1 ? "#666666" : "#10b981"} />
            </Pressable>
            <Text className="w-14 text-center text-base font-bold text-foreground">
              {hours} hr{hours === 1 ? "" : "s"}
            </Text>
            <Pressable
              accessibilityLabel="More hours"
              disabled={hours >= CASTER_MAX_HOURS}
              onPress={() => setHours((value) => clampHours(value + 1))}
              className="size-9 items-center justify-center rounded-lg border border-border/60 active:opacity-80"
            >
              <Ionicons
                name="add"
                size={18}
                color={hours >= CASTER_MAX_HOURS ? "#666666" : "#10b981"}
              />
            </Pressable>
          </View>
        </View>
      ) : null}

      <SectionLabel>Day</SectionLabel>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View className="flex-row gap-2">
          {days.map((option, index) => (
            <Chip
              key={option.toISOString()}
              active={index === dayIndex}
              label={formatDayChip(option, now)}
              onPress={() => {
                setDayIndex(index);
                setMinute(null);
              }}
            />
          ))}
        </View>
      </ScrollView>

      <SectionLabel>Start time</SectionLabel>
      {slots.length === 0 ? (
        <Text className="text-sm text-muted">No start times left today. Pick another day.</Text>
      ) : (
        <View className="flex-row flex-wrap gap-2">
          {slots.map((slot) => (
            <Chip
              key={slot}
              active={slot === minute}
              label={formatSlot(day, slot)}
              onPress={() => setMinute(slot)}
            />
          ))}
        </View>
      )}

      <SectionLabel>Where</SectionLabel>
      <TextInput
        accessibilityLabel="Park or facility"
        value={placeValue}
        onChangeText={setPlace}
        placeholder="Park or facility"
        placeholderTextColor="#888888"
        className={inputClass}
      />
      <TextInput
        accessibilityLabel="Court"
        value={court}
        onChangeText={setCourt}
        placeholder="Court (optional)"
        placeholderTextColor="#888888"
        className={`${inputClass} mt-2`}
      />

      <SectionLabel>Tip for your caster</SectionLabel>
      <View className="flex-row flex-wrap gap-2">
        {TIP_OPTIONS_CENTS.map((tip) => (
          <Chip
            key={tip}
            active={tip === tipCents}
            label={tip === 0 ? "No tip" : formatMoney(tip)}
            onPress={() => setTipCents(tip)}
          />
        ))}
      </View>
      <Text className="mt-1.5 text-[11px] text-muted">100% of tips go to your caster.</Text>

      <SectionLabel>Notes</SectionLabel>
      <TextInput
        accessibilityLabel="Request notes"
        value={notes}
        onChangeText={setNotes}
        multiline
        maxLength={400}
        placeholder="Angle, match type, anything the caster should know"
        placeholderTextColor="#888888"
        className={`${inputClass} min-h-20`}
        textAlignVertical="top"
      />

      <View className="mt-6 rounded-xl border border-border/60 bg-surface p-4">
        <View className="flex-row justify-between">
          <Text className="text-xs text-muted">
            {pkg === "tournament"
              ? `Tournament block (${quote.hours} hrs)`
              : `Casting (${quote.hours} hr${quote.hours === 1 ? "" : "s"} @ ${formatMoney(CASTER_HOURLY_CENTS)}/hr)`}
          </Text>
          <Text className="text-xs text-foreground">{formatMoney(quote.baseCents)}</Text>
        </View>
        {quote.tipCents > 0 ? (
          <View className="mt-1.5 flex-row justify-between">
            <Text className="text-xs text-emerald-400">Caster tip</Text>
            <Text className="text-xs text-emerald-400">+{formatMoney(quote.tipCents)}</Text>
          </View>
        ) : null}
        <View className="mt-3 flex-row justify-between border-t border-border/60 pt-3">
          <Text className="text-sm font-bold text-foreground">Total</Text>
          <Text className="text-sm font-bold text-foreground">{formatMoney(quote.totalCents)}</Text>
        </View>
        <Text className="mt-1 text-[11px] text-muted">
          Paid now, held until the job is done. Taxes are added at checkout.
        </Text>
      </View>

      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => void submit()}
        className={`mt-4 flex-row items-center justify-center gap-2 rounded-lg bg-[#005c23] py-3.5 active:opacity-90 ${busy ? "opacity-60" : ""}`}
      >
        {busy ? (
          <ActivityIndicator color="#ffffff" />
        ) : (
          <Ionicons name="card-outline" size={18} color="#ffffff" />
        )}
        <Text className="text-sm font-bold text-white">
          {busy ? "Opening checkout" : `Pay ${formatMoney(quote.totalCents)} and request`}
        </Text>
      </Pressable>
    </ScrollView>
  );
}
