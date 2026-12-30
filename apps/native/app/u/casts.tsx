import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "@/components/safe-area-view";

import { ScreenHeader } from "@/components/header";
import { formatMoney } from "@/lib/active-mode";
import { authClient } from "@/lib/auth-client";
import {
  canRedispatch,
  CASTING_TABS,
  castingStatusLabel,
  filterCastingJobs,
  formatJobWhen,
  needsPayment,
  type CastingJob,
  type CastingTab,
} from "@/lib/casting";
import {
  useCancelCastingJob,
  useCastingJobs,
  usePayCastingJob,
  useRedispatchCastingJob,
} from "@/lib/hooks";

const firstLine = (notes?: string | null) =>
  notes?.split("\n").find((line) => line.startsWith("Place: "))?.slice(7) ?? null;

function JobCard({ job, userId }: { job: CastingJob; userId?: string | null }) {
  const pay = usePayCastingJob();
  const redispatch = useRedispatchCastingJob();
  const cancel = useCancelCastingJob();
  const isRequester = job.requesterUserId === userId;
  const cancellable =
    isRequester &&
    !["cancelled", "completed", "declined", "failed"].includes(job.status);
  const place = firstLine(job.notes) ?? job.courtLabel ?? "Court to be confirmed";

  const fail = (title: string) => (error: unknown) =>
    Alert.alert(title, error instanceof Error ? error.message : "Try again in a moment.");

  return (
    <View className="mb-3 rounded-xl border border-border/60 bg-surface p-4">
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <Text className="text-sm font-bold text-foreground">{formatJobWhen(job)}</Text>
          <Text className="mt-0.5 text-xs text-muted" numberOfLines={1}>
            {place} · {job.requestedHours} hr{job.requestedHours === 1 ? "" : "s"}
            {job.priceCents ? ` · ${formatMoney(job.priceCents)}` : ""}
          </Text>
          {!isRequester ? (
            <Text className="mt-0.5 text-[11px] text-emerald-400">You're the caster</Text>
          ) : null}
        </View>
        <View className="rounded-full bg-[#005c23]/20 px-2.5 py-1">
          <Text className="text-[11px] font-bold text-emerald-400">
            {castingStatusLabel(job.status)}
          </Text>
        </View>
      </View>

      {isRequester && needsPayment(job) ? (
        <Pressable
          disabled={pay.isPending}
          onPress={() => pay.mutate(job.id, { onError: fail("Payment did not start") })}
          className="mt-3 flex-row items-center justify-center gap-2 rounded-lg bg-[#005c23] py-2.5 active:opacity-90"
        >
          {pay.isPending ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <Ionicons name="card-outline" size={16} color="#ffffff" />
          )}
          <Text className="text-sm font-bold text-white">Pay to dispatch</Text>
        </Pressable>
      ) : null}

      {canRedispatch(job, userId) ? (
        <Pressable
          disabled={redispatch.isPending}
          onPress={() =>
            redispatch.mutate(job.id, {
              onError: fail("Could not re-dispatch"),
              onSuccess: () =>
                Alert.alert("Sent to the next caster", "We'll let you know when someone accepts."),
            })
          }
          className="mt-3 items-center rounded-lg border border-border/60 py-2.5 active:opacity-80"
        >
          <Text className="text-sm font-semibold text-foreground">
            Caster didn't show? Re-dispatch
          </Text>
        </Pressable>
      ) : null}

      {cancellable ? (
        <Pressable
          disabled={cancel.isPending}
          onPress={() =>
            Alert.alert(
              "Cancel this request?",
              job.paymentStatus === "paid" ? "Your payment will be refunded." : undefined,
              [
                { style: "cancel", text: "Keep it" },
                {
                  onPress: () => cancel.mutate(job.id, { onError: fail("Could not cancel") }),
                  style: "destructive",
                  text: "Cancel request",
                },
              ]
            )
          }
          className="mt-2 items-center py-1.5"
        >
          <Text className="text-xs font-semibold text-muted">Cancel request</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Casting requests inbox, the phone version of /u/casts. */
export default function CastingRequestsScreen() {
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const userId = session?.user?.id;
  const [tab, setTab] = useState<CastingTab>("all");
  const { data: jobs = [], isLoading, isRefetching, refetch, error } = useCastingJobs(
    Boolean(userId)
  );
  const visible = filterCastingJobs(jobs, tab);

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-background">
      <ScreenHeader showBack title="Casting requests" subtitle="Your booked casters" />
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        refreshControl={
          <RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor="#10b981" />
        }
      >
        <Pressable
          onPress={() => router.push("/u/casts/new" as never)}
          className="mb-4 flex-row items-center justify-center gap-2 rounded-lg bg-[#005c23] py-3 active:opacity-90"
        >
          <Ionicons name="add" size={18} color="#ffffff" />
          <Text className="text-sm font-bold text-white">New request</Text>
        </Pressable>

        <View className="mb-4 flex-row flex-wrap gap-2">
          {CASTING_TABS.map((option) => {
            const count = filterCastingJobs(jobs, option.key).length;
            const active = option.key === tab;
            return (
              <Pressable
                key={option.key}
                onPress={() => setTab(option.key)}
                className={`rounded-full border px-3.5 py-1.5 ${active ? "border-[#005c23] bg-[#005c23]" : "border-border/60 bg-surface"}`}
              >
                <Text className={`text-xs font-semibold ${active ? "text-white" : "text-foreground"}`}>
                  {option.label} {count > 0 ? `(${count})` : ""}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {!userId ? (
          <Text className="text-sm text-muted">Sign in to see your casting requests.</Text>
        ) : isLoading ? (
          <ActivityIndicator color="#10b981" />
        ) : error ? (
          <Text className="text-sm text-muted">Could not load requests. Pull to retry.</Text>
        ) : visible.length === 0 ? (
          <View className="rounded-xl border border-border/60 bg-surface p-5">
            <Text className="text-sm font-bold text-foreground">Nothing here yet</Text>
            <Text className="mt-1 text-xs text-muted">
              Book a caster to record, stream and clip your next match.
            </Text>
          </View>
        ) : (
          visible.map((job) => <JobCard key={job.id} job={job} userId={userId} />)
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
