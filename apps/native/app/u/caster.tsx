import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ScreenHeader } from "@/components/header";
import { formatMoney } from "@/lib/active-mode";
import { authClient } from "@/lib/auth-client";
import {
  canAcceptOffer,
  casterStatusCopy,
  isActiveCasterJob,
  nextCasterStep,
  type CasterHub,
  type CasterJob,
  type CasterOffer,
} from "@/lib/caster-hub";
import { castingStatusLabel, formatJobWhen } from "@/lib/casting";
import {
  useAdvanceCasterJob,
  useCasterHub,
  useRespondToOffer,
  useSetupPayouts,
} from "@/lib/hooks";

const place = (notes?: string | null) =>
  notes?.split("\n").find((line) => line.startsWith("Place: "))?.slice(7) ?? "Park TBD";

const fail = (title: string) => (error: unknown) =>
  Alert.alert(title, error instanceof Error ? error.message : "Try again in a moment.");

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-1 rounded-xl border border-border/60 bg-surface p-3">
      <Text className="text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</Text>
      <Text className="mt-1 text-lg font-bold text-foreground">{value}</Text>
    </View>
  );
}

function OfferCard({ hub, offer }: { hub: CasterHub; offer: CasterOffer }) {
  const respond = useRespondToOffer();
  const allowed = canAcceptOffer(hub, offer);
  const send = (status: "accepted" | "declined") =>
    respond.mutate(
      { jobId: offer.job.id, offerId: offer.offerId, status },
      {
        onError: fail(status === "accepted" ? "Could not accept" : "Could not decline"),
        onSuccess: () =>
          status === "accepted"
            ? Alert.alert("Job claimed", "The player knows you're on the way.")
            : undefined,
      }
    );
  return (
    <View className="mb-3 rounded-xl border border-[#005c23] bg-surface p-4">
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <Text className="text-sm font-bold text-foreground">{formatJobWhen(offer.job)}</Text>
          <Text className="mt-0.5 text-xs text-muted" numberOfLines={1}>
            {place(offer.job.notes)} · {offer.job.requestedHours} hr
            {offer.job.requestedHours === 1 ? "" : "s"}
            {offer.distanceMiles != null ? ` · ${offer.distanceMiles.toFixed(1)} mi away` : ""}
          </Text>
        </View>
        <Text className="text-base font-bold text-emerald-400">
          {formatMoney(offer.job.payoutCents)}
        </Text>
      </View>
      <View className="mt-3 flex-row gap-2">
        <Pressable
          accessibilityRole="button"
          disabled={!allowed || respond.isPending}
          onPress={() => send("accepted")}
          className={`flex-1 items-center rounded-lg bg-[#005c23] py-2.5 active:opacity-90 ${allowed ? "" : "opacity-50"}`}
        >
          {respond.isPending ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <Text className="text-sm font-bold text-white">Accept</Text>
          )}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={respond.isPending}
          onPress={() => send("declined")}
          className="flex-1 items-center rounded-lg border border-border/60 py-2.5 active:opacity-80"
        >
          <Text className="text-sm font-semibold text-foreground">Pass</Text>
        </Pressable>
      </View>
      {!allowed ? (
        <Text className="mt-2 text-[11px] text-muted">Set up payouts to claim paid jobs.</Text>
      ) : null}
    </View>
  );
}

function JobCard({ job }: { job: CasterJob }) {
  const advance = useAdvanceCasterJob();
  const step = nextCasterStep(job.status);
  return (
    <View className="mb-3 rounded-xl border border-border/60 bg-surface p-4">
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <Text className="text-sm font-bold text-foreground">{formatJobWhen(job)}</Text>
          <Text className="mt-0.5 text-xs text-muted" numberOfLines={1}>
            {place(job.notes)}
            {job.courtLabel ? ` · ${job.courtLabel}` : ""} · {formatMoney(job.payoutCents)}
          </Text>
        </View>
        <View className="rounded-full bg-[#005c23]/20 px-2.5 py-1">
          <Text className="text-[11px] font-bold text-emerald-400">
            {castingStatusLabel(job.status)}
          </Text>
        </View>
      </View>
      {step ? (
        <Pressable
          accessibilityRole="button"
          disabled={advance.isPending}
          onPress={() =>
            advance.mutate({ id: job.id, status: step.status }, { onError: fail("Could not update") })
          }
          className="mt-3 items-center rounded-lg bg-[#005c23] py-2.5 active:opacity-90"
        >
          {advance.isPending ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <Text className="text-sm font-bold text-white">{step.label}</Text>
          )}
        </Pressable>
      ) : null}
    </View>
  );
}

/** Caster hub: offers, on-site jobs and earnings, the caster's side of the app. */
export default function CasterHubScreen() {
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const signedIn = Boolean(session?.user);
  const { data: hub, error, isLoading, isRefetching, refetch } = useCasterHub(signedIn);
  const payouts = useSetupPayouts();

  const jobs = hub?.jobs ?? [];
  const active = jobs.filter(isActiveCasterJob);
  const past = jobs.filter((job) => !isActiveCasterJob(job)).slice(0, 10);

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-background">
      <ScreenHeader showBack title="Caster hub" subtitle="Offers, jobs and earnings" />
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        refreshControl={
          <RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor="#10b981" />
        }
      >
        {!signedIn ? (
          <Text className="text-sm text-muted">Sign in to open your caster hub.</Text>
        ) : isLoading ? (
          <ActivityIndicator color="#10b981" />
        ) : error ? (
          <Text className="text-sm text-muted">Could not load your caster hub. Pull to retry.</Text>
        ) : !hub?.caster ? (
          <View className="rounded-2xl border border-border/60 bg-surface p-5">
            <Ionicons name="videocam" size={28} color="#10b981" />
            <Text className="mt-3 text-lg font-bold text-foreground">Get paid to cast matches</Text>
            <Text className="mt-1 text-sm text-muted">
              Record and stream games at parks near you. Players pay up front, you get paid after
              each job.
            </Text>
            <Pressable
              onPress={() => router.push("/casters" as never)}
              className="mt-4 items-center rounded-lg bg-[#005c23] py-3 active:opacity-90"
            >
              <Text className="text-sm font-bold text-white">Apply to be a caster</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <View className="mb-4 rounded-2xl border border-border/60 bg-surface p-4">
              <Text className="text-base font-bold text-foreground">
                {hub.caster.displayName ?? "Your caster profile"}
              </Text>
              <Text className="mt-1 text-xs text-muted">{casterStatusCopy(hub.caster)}</Text>
              {!hub.caster.payoutsReady ? (
                <Pressable
                  disabled={payouts.isPending}
                  onPress={() => payouts.mutate(undefined, { onError: fail("Payout setup failed") })}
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
