import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "@/components/safe-area-view";

import { ScreenHeader } from "@/components/header";
import { CASTER_HOURLY_CENTS, formatMoney } from "@/lib/active-mode";
import { authClient } from "@/lib/auth-client";
import {
  canAcceptOffer,
  casterJobLabel,
  casterOfferPayoutCents,
  casterStatusCopy,
  isActiveCasterJob,
  nextCasterStep,
  type CasterHub,
  type CasterJob,
  type CasterOffer,
} from "@/lib/caster-hub";
import { formatJobWhen, jobPlaceLabel } from "@/lib/casting";
import {
  useApplyAsCaster,
  useCasterHub,
  useRespondToOffer,
  useSetupPayouts,
} from "@/lib/hooks";

const fail = (title: string) => (error: unknown) =>
  Alert.alert(title, error instanceof Error ? error.message : "Try again in a moment.");

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-1 rounded-xl border border-border/60 bg-surface p-3">
      <Text className="text-[11px] font-semibold uppercase tracking-wide text-muted">
        {label}
      </Text>
      <Text className="mt-1 text-lg font-bold text-foreground">{value}</Text>
    </View>
  );
}

function OfferCard({ hub, offer }: { hub: CasterHub; offer: CasterOffer }) {
  const router = useRouter();
  const respond = useRespondToOffer();
  const allowed = canAcceptOffer(hub, offer);
  const [secondsLeft, setSecondsLeft] = useState(30);

  useEffect(() => {
    const expiresMs = offer.expiresAt ? Date.parse(offer.expiresAt) : Date.now() + 30_000;
    const tick = () => {
      const rem = Math.max(0, Math.ceil((expiresMs - Date.now()) / 1000));
      setSecondsLeft(Math.min(30, rem));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [offer.expiresAt]);

  const payout = casterOfferPayoutCents(offer.job);
  const tipCents = offer.job.tipCents ?? 0;
  const place = jobPlaceLabel(offer.job);
  const modeLabel = offer.job.mode === "live" ? "Live stream" : "Record it";
  const isAsap = Date.parse(offer.job.startsAt) <= Date.now() + 20 * 60_000;
  const distanceText =
    offer.distanceMiles != null
      ? `${offer.distanceMiles.toFixed(1)} mi · about ${Math.max(2, Math.round(offer.distanceMiles * 3))} min away`
      : null;

  const send = (status: "accepted" | "declined") =>
    respond.mutate(
      { jobId: offer.job.id, offerId: offer.offerId, status },
      {
        onError: fail(status === "accepted" ? "Could not accept" : "Could not decline"),
        onSuccess: () => {
          if (status === "accepted") {
            router.push(`/u/caster/${offer.job.id}` as never);
          }
        },
      }
    );

  return (
    <View className="mb-3 rounded-2xl border border-[#005c23] bg-surface p-4">
      <View className="flex-row items-center justify-between">
        <View className="rounded-full bg-[#005c23]/20 px-2.5 py-0.5">
          <Text className="text-[11px] font-bold text-emerald-400">New order</Text>
        </View>
        <Text
          className="text-xs font-semibold text-muted"
          style={{ fontVariant: ["tabular-nums"] }}
        >
          {`0:${String(secondsLeft).padStart(2, "0")} left`}
        </Text>
      </View>

      {/* Countdown bar */}
      <View className="mt-2 h-1 w-full overflow-hidden rounded-full bg-surface-secondary">
        <View
          className="h-full rounded-full bg-[#005c23]"
          style={{ width: `${(secondsLeft / 30) * 100}%` }}
        />
      </View>

      <View className="mt-3 flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <Text className="text-base font-bold text-foreground" numberOfLines={1}>
            {`${place}${offer.job.courtLabel ? ` · Court ${offer.job.courtLabel}` : ""}`}
          </Text>
          <Text className="mt-0.5 text-xs text-muted" numberOfLines={1}>
            {[distanceText, isAsap ? "ASAP" : formatJobWhen(offer.job)]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </View>
        <View className="items-end">
          <Text className="text-xl font-black text-emerald-400">
            {formatMoney(payout)}
          </Text>
          {tipCents > 0 ? (
            <Text className="text-[11px] text-muted">
              {`incl. ${formatMoney(tipCents)} tip`}
            </Text>
          ) : null}
        </View>
      </View>

      <View className="mt-3 flex-row gap-2">
        <View className="flex-1 rounded-xl border border-border/60 bg-background p-2.5">
          <Text className="text-[10px] font-semibold uppercase text-muted">Job</Text>
          <Text className="mt-0.5 text-xs font-bold text-foreground">{modeLabel}</Text>
        </View>
        <View className="flex-1 rounded-xl border border-border/60 bg-background p-2.5">
          <Text className="text-[10px] font-semibold uppercase text-muted">Length</Text>
          <Text className="mt-0.5 text-xs font-bold text-foreground">
            {`${offer.job.requestedHours} hour${offer.job.requestedHours === 1 ? "" : "s"}`}
          </Text>
        </View>
      </View>

      <View className="mt-3 flex-row gap-2.5">
        <Pressable
          accessibilityRole="button"
          disabled={respond.isPending}
          onPress={() => send("declined")}
          className="h-11 flex-1 items-center justify-center rounded-lg border border-border/60 bg-background active:opacity-80"
        >
          <Text className="text-sm font-semibold text-foreground">Decline</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={!allowed || respond.isPending}
          onPress={() => send("accepted")}
          className={`h-11 flex-1 items-center justify-center rounded-lg bg-[#005c23] active:opacity-90 ${
            allowed ? "" : "opacity-50"
          }`}
        >
          {respond.isPending ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <Text className="text-sm font-bold text-white">Accept</Text>
          )}
        </Pressable>
      </View>
      {!allowed ? (
        <Text className="mt-2 text-[11px] text-muted">
          Set up payouts to claim paid jobs.
        </Text>
      ) : null}
    </View>
  );
}

function JobCard({ job }: { job: CasterJob }) {
  const router = useRouter();
  const step = nextCasterStep(job.status);
  const place = jobPlaceLabel(job);

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(`/u/caster/${job.id}` as never)}
      className="mb-3 rounded-xl border border-border/60 bg-surface p-4 active:opacity-90"
    >
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <Text className="text-sm font-bold text-foreground">
            {`${place}${job.courtLabel ? ` · Court ${job.courtLabel}` : ""}`}
          </Text>
          <Text className="mt-0.5 text-xs text-muted" numberOfLines={1}>
            {`${formatJobWhen(job)} · ${formatMoney(casterOfferPayoutCents(job))}`}
          </Text>
        </View>
        <View className="rounded-full bg-[#005c23]/20 px-2.5 py-1">
          <Text className="text-[11px] font-bold text-emerald-400">
            {casterJobLabel(job.status)}
          </Text>
        </View>
      </View>
      {step ? (
        <View className="mt-3 items-center rounded-lg bg-[#005c23] py-2.5">
          <Text className="text-sm font-bold text-white">{step.label}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/** Caster hub: online offers, active job flow, and earnings. */
export default function CasterHubScreen() {
  const { data: session } = authClient.useSession();
  const signedIn = Boolean(session?.user);
  const { data: hub, error, isLoading, isRefetching, refetch } = useCasterHub(signedIn);
  const payouts = useSetupPayouts();
  const apply = useApplyAsCaster();

  const [displayName, setDisplayName] = useState(session?.user?.name ?? "");
  const [homeCity, setHomeCity] = useState("");

  const jobs = hub?.jobs ?? [];
  const active = jobs.filter(isActiveCasterJob);
  const past = jobs.filter((job) => !isActiveCasterJob(job)).slice(0, 10);

  const submitApplication = () => {
    const name = displayName.trim() || session?.user?.name?.trim() || "";
    if (!name) {
      Alert.alert("Name required", "Enter the name players will see.");
      return;
    }
    apply.mutate(
      {
        bio: homeCity.trim() ? `Based in ${homeCity.trim()}.` : undefined,
        displayName: name,
        hourlyRateCents: CASTER_HOURLY_CENTS,
        serviceRadiusMiles: 25,
      },
      {
        onError: fail("Could not apply"),
        onSuccess: () => {
          if (Platform.OS === "ios") {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          }
          Alert.alert("Application sent", "We'll notify you once you're approved.");
        },
      }
    );
  };

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-background">
      <ScreenHeader showBack title="Caster hub" subtitle="Offers, jobs and earnings" />
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => void refetch()}
            tintColor="#10b981"
          />
        }
      >
        {!signedIn ? (
          <Text className="text-sm text-muted">Sign in to open your caster hub.</Text>
        ) : isLoading ? (
          <ActivityIndicator color="#10b981" />
        ) : error ? (
          <Text className="text-sm text-muted">
            Could not load your caster hub. Pull to retry.
          </Text>
        ) : !hub?.caster ? (
          <View className="rounded-2xl border border-border/60 bg-surface p-5">
            <Ionicons name="videocam" size={28} color="#10b981" />
            <Text className="mt-3 text-lg font-bold text-foreground">
              Get paid to cast matches
            </Text>
            <Text className="mt-1 text-sm text-muted">
              Record and stream games at parks near you. Keep 90% of the session rate plus
              100% of every tip.
            </Text>
            <TextInput
              onChangeText={setDisplayName}
              placeholder="Your display name"
              placeholderTextColor="#71717a"
              value={displayName}
              className="mt-4 rounded-lg border border-border/60 bg-background px-3.5 py-2.5 text-sm text-foreground"
            />
            <TextInput
              onChangeText={setHomeCity}
              placeholder="Home city (optional)"
              placeholderTextColor="#71717a"
              value={homeCity}
              className="mt-2.5 rounded-lg border border-border/60 bg-background px-3.5 py-2.5 text-sm text-foreground"
            />
            <Pressable
              disabled={apply.isPending}
              onPress={submitApplication}
              className="mt-4 h-11 items-center justify-center rounded-lg bg-[#005c23] active:opacity-90"
            >
              {apply.isPending ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text className="text-sm font-bold text-white">Apply to be a caster</Text>
              )}
            </Pressable>
          </View>
        ) : (
          <>
            <View className="mb-4 rounded-2xl border border-border/60 bg-surface p-4">
              <View className="flex-row items-center justify-between">
                <Text className="text-base font-bold text-foreground">
                  {hub.caster.displayName ?? "Your caster profile"}
                </Text>
                <View className="flex-row items-center gap-1.5 rounded-full bg-[#005c23]/20 px-2.5 py-1">
                  <View className="h-2 w-2 rounded-full bg-emerald-400" />
                  <Text className="text-[11px] font-bold text-emerald-400">
                    {hub.caster.status === "active" ? "Online" : hub.caster.status}
                  </Text>
                </View>
              </View>
              <Text className="mt-1 text-xs text-muted">{casterStatusCopy(hub.caster)}</Text>
              {!hub.caster.payoutsReady ? (
                <Pressable
                  disabled={payouts.isPending}
                  onPress={() =>
                    payouts.mutate(undefined, { onError: fail("Payout setup failed") })
                  }
                  className="mt-3 flex-row items-center justify-center gap-2 rounded-lg bg-[#005c23] py-2.5 active:opacity-90"
                >
                  {payouts.isPending ? (
                    <ActivityIndicator color="#ffffff" />
                  ) : (
                    <Ionicons name="card-outline" size={16} color="#ffffff" />
                  )}
                  <Text className="text-sm font-bold text-white">Set up payouts</Text>
                </Pressable>
              ) : null}
            </View>

            <View className="mb-2 flex-row gap-2">
              <Stat label="Paid out" value={formatMoney(hub.earnings?.paidOutCents ?? 0)} />
              <Stat label="On the way" value={formatMoney(hub.earnings?.pendingCents ?? 0)} />
            </View>
            <View className="mb-5 flex-row gap-2">
              <Stat label="Jobs done" value={String(hub.earnings?.completedJobs ?? 0)} />
              <Stat label="Upcoming" value={String(hub.earnings?.upcomingJobs ?? 0)} />
            </View>

            <Text className="mb-2 text-sm font-bold text-foreground">New offers</Text>
            {(hub.offers ?? []).length === 0 ? (
              <Text className="mb-5 text-xs text-muted">
                No offers right now. We'll notify you when a player nearby books.
              </Text>
            ) : (
              <View className="mb-2">
                {(hub.offers ?? []).map((offer) => (
                  <OfferCard key={offer.offerId} hub={hub} offer={offer} />
                ))}
              </View>
            )}

            {active.length > 0 ? (
              <>
                <Text className="mb-2 text-sm font-bold text-foreground">Your jobs</Text>
                {active.map((job) => (
                  <JobCard key={job.id} job={job} />
                ))}
              </>
            ) : null}

            {past.length > 0 ? (
              <>
                <Text className="mb-2 mt-3 text-sm font-bold text-foreground">History</Text>
                {past.map((job) => (
                  <JobCard key={job.id} job={job} />
                ))}
              </>
            ) : null}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
