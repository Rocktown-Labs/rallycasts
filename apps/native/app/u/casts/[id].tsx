import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useVideoPlayer, VideoView } from "expo-video";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "@/components/safe-area-view";

import { formatMoney } from "@/lib/active-mode";
import { authClient } from "@/lib/auth-client";
import {
  castingStatusLabel,
  formatJobWhen,
  formatOrderCode,
  getDeliveredVideoId,
  isRequesterCancellable,
  isTripFeeStatus,
  jobPlaceLabel,
  needsPayment,
  ORDER_TIMELINE_STEPS,
  type CastingJob,
} from "@/lib/casting";
import { formatClipTime } from "@/lib/clips";
import {
  useArriveCastingJob,
  useCancelCastingJob,
  useCancelPreview,
  useCastingJob,
  useCastingPresence,
  usePayCastingJob,
  usePauseOnBlur,
  useRateCastingJob,
  useRespondExtension,
  useSuggestedClips,
  useTipCastingJob,
  useVideo,
} from "@/lib/hooks";

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

function RawVideoPlayer({
  durationSeconds,
  playbackId,
  token,
}: {
  durationSeconds?: number | null;
  playbackId?: string | null;
  token?: string | null;
}) {
  const source = playbackId
    ? `https://stream.mux.com/${playbackId}.m3u8${token ? `?token=${encodeURIComponent(token)}` : ""}`
    : null;

  const player = useVideoPlayer(source ?? "", (instance) => {
    instance.loop = false;
  });

  usePauseOnBlur(player);

  if (!source) {
    return (
      <View className="h-48 items-center justify-center rounded-xl border border-border/60 bg-surface">
        <Ionicons color="#10b981" name="videocam-outline" size={32} />
        <Text className="mt-2 text-xs text-muted">Raw video is preparing...</Text>
      </View>
    );
  }

  return (
    <View className="overflow-hidden rounded-xl border border-border/60 bg-black">
      <VideoView
        allowsPictureInPicture
        nativeControls
        player={player}
        style={{ height: 210, width: "100%" }}
      />
      {durationSeconds ? (
        <View className="absolute bottom-2 right-2 rounded-md bg-black/75 px-2 py-0.5">
          <Text className="text-[11px] font-bold text-white">
            {formatClipTime(durationSeconds)}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function PresenceCountdownSheet({
  cancelTripFee,
  deadlineIso,
  onCancelOrder,
  onStillHere,
  parkName,
  pending,
}: {
  cancelTripFee: boolean;
  deadlineIso: string;
  onCancelOrder: () => void;
  onStillHere: () => void;
  parkName: string;
  pending: boolean;
}) {
  const [remainingMs, setRemainingMs] = useState(() =>
    Math.max(0, Date.parse(deadlineIso) - Date.now())
  );

  useEffect(() => {
    const update = () =>
      setRemainingMs(Math.max(0, Date.parse(deadlineIso) - Date.now()));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [deadlineIso]);

  const secs = Math.ceil(remainingMs / 1000);
  const mins = Math.floor(secs / 60);
  const remSecs = secs % 60;
  const pct = Math.min(100, Math.max(0, (remainingMs / (5 * 60_000)) * 100));

  return (
    <Modal animationType="slide" presentationStyle="overFullScreen" transparent visible>
      <View className="flex-1 justify-end bg-black/60">
        <View className="rounded-t-3xl border-t border-border bg-background px-5 pb-8 pt-4">
          <View className="mb-4 items-center">
            <View className="h-1 w-10 rounded-full bg-border" />
          </View>
          <Text className="text-center text-xl font-bold text-foreground">
            {`Still at ${parkName}?`}
          </Text>
          <Text className="mt-2 text-center text-sm text-muted">
            {`You left the park area. We'll cancel in ${mins}:${String(remSecs).padStart(2, "0")} if we don't hear from you.`}
          </Text>

          <View className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-surface-secondary">
            <View
              className="h-full rounded-full bg-amber-400"
              style={{ width: `${pct}%` }}
            />
          </View>

          <View className="mt-5 flex-row gap-3">
            <Pressable
              disabled={pending}
              onPress={onCancelOrder}
              className="h-12 flex-1 items-center justify-center rounded-lg border border-border/60 bg-surface active:opacity-80"
            >
              <Text className="text-sm font-bold text-foreground">Cancel order</Text>
            </Pressable>
            <Pressable
              disabled={pending}
              onPress={onStillHere}
              className="h-12 flex-1 items-center justify-center rounded-lg bg-[#005c23] active:opacity-90"
            >
              <Text className="text-sm font-bold text-white">I'm still here</Text>
            </Pressable>
          </View>
          {cancelTripFee ? (
            <Text className="mt-3 text-center text-xs text-muted">
              Cancelling after a caster is on the way pays them $10 for the trip.
            </Text>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

/** Order Ticket Detail (RC-XXXX) — Status timeline, 4-digit meet-up code, presence, +1h, Raw Handoff. */
export default function OrderTicketScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const jobId = typeof id === "string" ? id : "";
  const { data: session } = authClient.useSession();
  const userId = session?.user?.id;

  const { data: job, isLoading, isRefetching, refetch, error } = useCastingJob(
    jobId,
    Boolean(userId)
  );
  const { data: cancelPreview } = useCancelPreview(jobId, Boolean(job));
  const pay = usePayCastingJob();
  const cancel = useCancelCastingJob();
  const presence = useCastingPresence(jobId);
  const arrive = useArriveCastingJob(jobId);
  const respondExt = useRespondExtension(jobId);
  const tip = useTipCastingJob(jobId);
  const rate = useRateCastingJob(jobId);

  const deliveredVideoId = getDeliveredVideoId(job);
  const { data: deliveredVideo } = useVideo(deliveredVideoId ?? "");
  const { data: suggestedData } = useSuggestedClips(
    deliveredVideoId ?? "",
    Boolean(deliveredVideoId)
  );

  const [rateOpen, setRateOpen] = useState(false);
  const [stars, setStars] = useState(5);
  const [rateComment, setRateComment] = useState("");

  const isRequester = Boolean(job && userId && job.requesterUserId === userId);
  const code = job ? formatOrderCode(job) : "";
  const place = job ? jobPlaceLabel(job) : "";
  const suggestions = suggestedData?.clips ?? [];

  const showPresenceSheet = Boolean(
    isRequester &&
      job?.presenceDeadlineAt &&
      Date.parse(job.presenceDeadlineAt) > Date.now() &&
      ["requested", "offered", "accepted", "en_route", "arrived"].includes(job.status)
  );

  const handleImHere = async () => {
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) {
        Alert.alert("Location needed", "Turn on location so we can confirm you're at the park.");
        return;
      }
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const res = await arrive.mutateAsync({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
      });
      if (res.offered === 0 && !res.dispatchedAt) {
        Alert.alert("Looking for a caster", "You're checked in. We're notifying nearby casters.");
      } else {
        Alert.alert("You're checked in", "Your request has been sent to nearby casters.");
      }
    } catch (err) {
      Alert.alert("Could not check in", errorText(err, "Move closer to the park and try again."));
    }
  };

  const confirmCancel = () => {
    if (!job) {
      return;
    }
    const tripApplies = Boolean(cancelPreview?.tripFeeApplies);
    const refundText = cancelPreview
      ? tripApplies
        ? `Cancelling after a caster is on the way pays them ${formatMoney(cancelPreview.feeCents)} for the trip. You'll get ${formatMoney(cancelPreview.refundCents)} back.`
        : `You'll get a full refund of ${formatMoney(cancelPreview.refundCents)}.`
      : job.paymentStatus === "paid"
        ? "Your payment will be refunded."
        : undefined;

    Alert.alert("Cancel this order?", refundText, [
      { style: "cancel", text: "Keep order" },
      {
        onPress: () =>
          cancel.mutate(job.id, {
            onError: (err) => Alert.alert("Could not cancel", errorText(err, "Try again.")),
            onSuccess: (res) => {
              if (res.refundedCents) {
                Alert.alert("Order cancelled", `${formatMoney(res.refundedCents)} refunded.`);
              }
            },
          }),
        style: "destructive",
        text: "Cancel order",
      },
    ]);
  };

  const raiseTip = (cents: number) =>
    tip.mutate(cents, {
      onError: (err) => Alert.alert("Could not update tip", errorText(err, "Try again.")),
    });

  const submitRating = () =>
    rate.mutate(
      { comment: rateComment.trim() || undefined, rating: stars },
      {
        onError: (err) => Alert.alert("Could not send rating", errorText(err, "Try again.")),
        onSuccess: () => {
          setRateOpen(false);
          Alert.alert("Thanks!", "Your rating was saved.");
        },
      }
    );

  const currentStepIdx = useMemo(() => {
    if (!job) {
      return -1;
    }
    let last = -1;
    ORDER_TIMELINE_STEPS.forEach((step, idx) => {
      if (step.statuses.includes(job.status)) {
        last = idx;
      }
    });
    return last;
  }, [job]);

  if (isLoading) {
    return (
      <SafeAreaView edges={["top"]} className="flex-1 bg-background">
        <ActivityIndicator className="mt-16" color="#10b981" />
      </SafeAreaView>
    );
  }

  if (error || !job) {
    return (
      <SafeAreaView edges={["top"]} className="flex-1 bg-background px-4 pt-4">
        <Pressable onPress={() => router.back()} className="mb-4 h-9 w-9 justify-center">
          <Ionicons color="#ffffff" name="chevron-back" size={22} />
        </Pressable>
        <Text className="text-sm text-muted">Order ticket not found.</Text>
      </SafeAreaView>
    );
  }

  const hasCasterName = Boolean(
    (job.caster?.displayName ?? job.caster?.name)?.trim()
  );
  const casterName =
    job.caster?.displayName ?? job.caster?.name ?? "Your caster";

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-background">
      {/* Header */}
      <View className="flex-row items-center justify-between border-b border-border/60 px-4 pb-3 pt-2">
        <View className="flex-row items-center gap-3 flex-1">
          <Pressable
            accessibilityLabel="Back"
            accessibilityRole="button"
            onPress={() => router.back()}
            className="h-9 w-9 items-center justify-center rounded-full border border-border/70 bg-surface"
          >
            <Ionicons color="#ffffff" name="chevron-back" size={20} />
          </Pressable>
          <View className="flex-1">
            <Text className="text-base font-bold text-foreground">{`Order ${code}`}</Text>
            <Text className="text-xs text-muted" numberOfLines={1}>
              {`${place}${job.courtLabel ? ` · Court ${job.courtLabel}` : ""}`}
            </Text>
          </View>
        </View>
        <View className="rounded-full bg-[#005c23]/20 px-3 py-1">
          <Text className="text-xs font-bold text-emerald-400">
            {castingStatusLabel(job.status)}
          </Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => void refetch()}
            tintColor="#10b981"
          />
        }
      >
        {/* Pay prompt if unpaid */}
        {isRequester && needsPayment(job) ? (
          <Pressable
            disabled={pay.isPending}
            onPress={() =>
              pay.mutate(job.id, {
                onError: (err) => Alert.alert("Payment did not start", errorText(err, "Try again.")),
              })
            }
            className="mb-4 flex-row items-center justify-center gap-2 rounded-lg bg-[#005c23] py-3 active:opacity-90"
          >
            {pay.isPending ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text className="text-sm font-bold text-white">
                {`Pay ${formatMoney(job.priceCents ?? 0)} to dispatch`}
              </Text>
            )}
          </Pressable>
        ) : null}

        {/* Later booking: I'm here button */}
        {isRequester && job.holdForArrival && !job.dispatchedAt && job.paymentStatus === "paid" ? (
          <View className="mb-4 rounded-xl border border-[#005c23] bg-surface p-4">
            <Text className="text-sm font-bold text-foreground">
              {`Scheduled for ${formatJobWhen(job)}`}
            </Text>
            <Text className="mt-1 text-xs text-muted">
              We'll send nearby casters as soon as you're at the park.
            </Text>
            <Pressable
              disabled={arrive.isPending}
              onPress={() => void handleImHere()}
              className="mt-3 h-11 items-center justify-center rounded-lg bg-[#005c23] active:opacity-90"
            >
              {arrive.isPending ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text className="text-sm font-bold text-white">I'm here</Text>
              )}
            </Pressable>
          </View>
        ) : null}

        {/* Still searching + Raise tip */}
        {isRequester &&
        (job.status === "requested" || job.status === "offered") &&
        job.paymentStatus === "paid" &&
        !job.holdForArrival ? (
          <View className="mb-4 items-center rounded-xl border border-border/60 bg-surface p-5">
            <View className="h-16 w-16 items-center justify-center rounded-full border-2 border-[#005c23] bg-[#005c23]/20">
              <Ionicons color="#10b981" name="videocam" size={26} />
            </View>
            <Text className="mt-3 text-lg font-bold text-foreground">Still searching</Text>
            <Text className="mt-1 text-center text-xs text-muted">
              We're notifying casters nearby and widening the search automatically.
            </Text>
            <View className="mt-4 w-full rounded-xl border border-border/60 bg-background p-3">
              <Text className="text-xs font-bold text-foreground">
                Raise the tip to get picked faster
              </Text>
              <Text className="text-[11px] text-muted">Casters see it right away</Text>
              <View className="mt-2.5 flex-row gap-2">
                {[500, 1000, 1500].map((cents) => (
                  <Pressable
                    key={cents}
                    disabled={tip.isPending}
                    onPress={() => raiseTip(cents)}
                    className="flex-1 items-center rounded-full border border-border/60 bg-surface py-2 active:opacity-80"
                  >
                    <Text className="text-xs font-bold text-foreground">
                      {`+${formatMoney(cents)}`}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          </View>
        ) : null}

        {/* Assigned caster card */}
        {job.casterUserId && job.status !== "cancelled" ? (
          <View className="mb-4 rounded-xl border border-border/60 bg-surface p-4">
            <View className="flex-row items-center gap-3">
              <View className="h-11 w-11 items-center justify-center rounded-full bg-[#005c23]">
                {hasCasterName ? (
                  <Text className="text-sm font-bold text-white">
                    {casterName.slice(0, 2).toUpperCase()}
                  </Text>
                ) : (
                  <Ionicons color="#ffffff" name="videocam" size={18} />
                )}
              </View>
              <View className="flex-1">
                <Text className="text-sm font-bold text-foreground">{casterName}</Text>
                <Text className="text-xs text-muted">
                  {job.caster?.rating ? `★ ${job.caster.rating.toFixed(1)} · ` : ""}
                  {castingStatusLabel(job.status)}
                </Text>
              </View>
            </View>
          </View>
        ) : null}

        {/* Big 4-digit meet-up code (requester only, before recording) */}
        {isRequester &&
        job.meetupCode &&
        ["accepted", "en_route", "arrived"].includes(job.status) ? (
          <View className="mb-4 items-center rounded-xl border border-border/60 bg-surface p-5">
            <Text className="text-xs font-bold uppercase tracking-wider text-muted">
              {`Show ${casterName} this code`}
            </Text>
            <Text
              className="mt-2 text-4xl font-black tracking-[12px] text-foreground"
              style={{ fontVariant: ["tabular-nums"] }}
            >
              {job.meetupCode}
            </Text>
            <Text className="mt-2 text-xs text-muted">
              They enter it to confirm they found you
            </Text>
          </View>
        ) : null}

        {/* +1 hour extension request */}
        {isRequester && job.extensionRequestedAt ? (
          <View className="mb-4 rounded-xl border border-[#005c23] bg-surface p-4">
            <Text className="text-sm font-bold text-foreground">
              {`${casterName} asked to add ${job.extensionRequestedHours ?? 1} hour`}
            </Text>
            <Text className="mt-1 text-xs text-muted">
              Approve to keep recording on the same order.
            </Text>
            <View className="mt-3 flex-row gap-2.5">
              <Pressable
                disabled={respondExt.isPending}
                onPress={() => respondExt.mutate(false)}
                className="h-11 flex-1 items-center justify-center rounded-lg border border-border/60 bg-background"
              >
                <Text className="text-sm font-semibold text-foreground">Decline</Text>
              </Pressable>
              <Pressable
                disabled={respondExt.isPending}
                onPress={() => respondExt.mutate(true)}
                className="h-11 flex-1 items-center justify-center rounded-lg bg-[#005c23]"
              >
                <Text className="text-sm font-bold text-white">Approve & pay</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* Delivered: Raw Footage Handoff + Suggested Clips + Tip | Rate */}
        {job.status === "completed" ? (
          deliveredVideoId ? (
            <View className="mb-4">
              <Text className="mb-2 text-xs font-bold uppercase tracking-wider text-muted">
                Your raw video
              </Text>
              <RawVideoPlayer
                durationSeconds={
                  deliveredVideo?.durationSeconds ?? job.rawVideoDurationSeconds
                }
                playbackId={
                  deliveredVideo?.muxPlaybackId ?? job.rawVideoPlaybackId
                }
                token={job.rawVideoToken}
              />
              <Text className="mt-2 text-base font-bold text-foreground">
                {`${place}${job.courtLabel ? ` · Court ${job.courtLabel}` : ""}`}
              </Text>
              <Text className="mt-0.5 text-xs text-muted">
                1080p · only you can see it
              </Text>

              {/* Post as is | Edit and clip */}
              <View className="mt-3 flex-row gap-2.5">
                <Pressable
                  onPress={() =>
                    router.push(
                      `/videos/${deliveredVideoId}/clips?mode=post&jobId=${job.id}` as never
                    )
                  }
                  className="h-11 flex-1 items-center justify-center rounded-lg border border-border/60 bg-surface active:opacity-80"
                >
                  <Text className="text-sm font-bold text-foreground">Post as is</Text>
                </Pressable>
                <Pressable
                  onPress={() =>
                    router.push(`/videos/${deliveredVideoId}/clips?jobId=${job.id}` as never)
                  }
                  className="h-11 flex-1 items-center justify-center rounded-lg bg-[#005c23] active:opacity-90"
                >
                  <Text className="text-sm font-bold text-white">Edit and clip</Text>
                </Pressable>
              </View>

              {/* Suggested clips row (hidden when empty per spec §9 & §11.3) */}
              {suggestions.length > 0 ? (
                <View className="mt-5">
                  <View className="mb-2 flex-row items-center justify-between">
                    <Text className="text-xs font-bold uppercase tracking-wider text-muted">
                      Suggested clips
                    </Text>
                    <View className="rounded-full bg-[#005c23]/20 px-2.5 py-0.5">
                      <Text className="text-[11px] font-bold text-emerald-400">
                        {`Recommended · ${suggestions.length} clips`}
                      </Text>
                    </View>
                  </View>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    <View className="flex-row gap-2.5">
                      {suggestions.map((clip) => (
                        <Pressable
                          key={clip.id}
                          onPress={() =>
                            router.push(
                              `/videos/${deliveredVideoId}/clips?suggestionId=${clip.id}&jobId=${job.id}` as never
                            )
                          }
                          className="w-36 rounded-xl border border-border/60 bg-surface p-2.5 active:opacity-85"
                        >
                          <View className="h-16 items-end justify-end rounded-lg bg-[#005c23]/25 p-1.5">
                            <View className="rounded bg-black/75 px-1.5 py-0.5">
                              <Text className="text-[10px] font-bold text-white">
                                {formatClipTime(clip.endSeconds - clip.startSeconds)}
                              </Text>
                            </View>
                          </View>
                          <Text
                            className="mt-2 text-xs font-bold text-foreground"
                            numberOfLines={1}
                          >
                            {clip.label}
                          </Text>
                          <Text className="text-[11px] text-muted">
                            {formatClipTime(clip.startSeconds)}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </ScrollView>
                </View>
              ) : null}

              {/* Tip | Rate */}
              {isRequester ? (
                <View className="mt-5 flex-row gap-2.5">
                  <Pressable
                    disabled={tip.isPending}
                    onPress={() => raiseTip(500)}
                    className="h-11 flex-1 items-center justify-center rounded-lg border border-border/60 bg-surface"
                  >
                    <Text className="text-sm font-bold text-foreground">
                      {`+ Tip ${casterName}`}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setRateOpen(true)}
                    className="h-11 flex-1 items-center justify-center rounded-lg border border-border/60 bg-surface"
                  >
                    <Text className="text-sm font-bold text-foreground">Rate ★</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ) : (
            <View className="mb-4 rounded-xl border border-border/60 bg-surface p-4">
              <View className="flex-row items-center gap-3">
                <ActivityIndicator color="#10b981" size="small" />
                <View className="flex-1">
                  <Text className="text-sm font-bold text-foreground">
                    Preparing your video…
                  </Text>
                  <Text className="mt-0.5 text-xs text-muted">
                    Your caster finished recording. Your raw video will appear here shortly.
                  </Text>
                </View>
              </View>
            </View>
          )
        ) : null}

        {/* Status timeline */}
        <View className="rounded-xl border border-border/60 bg-surface p-4">
          <Text className="mb-3 text-xs font-bold uppercase tracking-wider text-muted">
            Order timeline
          </Text>
          <View className="gap-2.5">
            {ORDER_TIMELINE_STEPS.map((step, idx) => {
              const reached = idx <= currentStepIdx && job.status !== "cancelled";
              return (
                <View className="flex-row items-center gap-3" key={step.key}>
                  <View
                    className={`h-3 w-3 rounded-full ${
                      reached ? "bg-[#005c23]" : "bg-border/60"
                    }`}
                  />
                  <Text
                    className={`text-xs font-semibold ${
                      reached ? "text-foreground" : "text-muted"
                    }`}
                  >
                    {step.label}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>

        {/* Cancel button or non-interactive recording/uploading pill */}
        {isRequester &&
        isRequesterCancellable(job.status) &&
        cancelPreview?.cancellable !== false ? (
          <Pressable
            disabled={cancel.isPending}
            onPress={confirmCancel}
            className="mt-4 h-11 items-center justify-center rounded-lg border border-border/60 bg-surface active:opacity-80"
          >
            <Text className="text-sm font-semibold text-red-400">
              {["draft", "requested", "offered"].includes(job.status) &&
              !cancelPreview?.tripFeeApplies
                ? "Cancel · full refund"
                : cancelPreview?.tripFeeApplies || isTripFeeStatus(job.status)
                  ? "Cancel order · $10 caster trip fee"
                  : "Cancel order"}
            </Text>
          </Pressable>
        ) : isRequester &&
          (job.status === "recording" || job.status === "uploading") ? (
          <View className="mt-4 h-11 items-center justify-center rounded-lg border border-border/60 bg-surface/60">
            <Text className="text-sm font-semibold text-muted">
              {job.status === "recording" ? "Recording started" : "Uploading video"}
            </Text>
          </View>
        ) : null}
      </ScrollView>

      {/* 5-min geofence warning sheet */}
      {showPresenceSheet && job.presenceDeadlineAt ? (
        <PresenceCountdownSheet
          cancelTripFee={Boolean(cancelPreview?.tripFeeApplies)}
          deadlineIso={job.presenceDeadlineAt}
          onCancelOrder={confirmCancel}
          onStillHere={() => presence.mutate(true)}
          parkName={place}
          pending={presence.isPending || cancel.isPending}
        />
      ) : null}

      {/* Rate modal */}
      <Modal
        animationType="slide"
        onRequestClose={() => setRateOpen(false)}
        presentationStyle="overFullScreen"
        transparent
        visible={rateOpen}
      >
        <View className="flex-1 justify-end bg-black/60">
          <View className="rounded-t-3xl border-t border-border bg-background p-5 pb-8">
            <Text className="text-base font-bold text-foreground">
              {`Rate ${casterName}`}
            </Text>
            <View className="mt-3 flex-row gap-2">
              {[1, 2, 3, 4, 5].map((value) => (
                <Pressable
                  key={value}
                  onPress={() => setStars(value)}
                  className={`h-11 flex-1 items-center justify-center rounded-lg border ${
                    stars >= value
                      ? "border-[#005c23] bg-[#005c23]"
                      : "border-border/60 bg-surface"
                  }`}
                >
                  <Text className="text-base font-bold text-white">★</Text>
                </Pressable>
              ))}
            </View>
            <TextInput
              multiline
              onChangeText={setRateComment}
              placeholder="Optional feedback..."
              placeholderTextColor="#71717a"
              value={rateComment}
              className="mt-3 min-h-20 rounded-lg border border-border/60 bg-surface px-3.5 py-2.5 text-sm text-foreground"
            />
            <View className="mt-4 flex-row gap-2.5">
              <Pressable
                onPress={() => setRateOpen(false)}
                className="h-11 flex-1 items-center justify-center rounded-lg border border-border/60 bg-surface"
              >
                <Text className="text-sm font-semibold text-foreground">Cancel</Text>
              </Pressable>
              <Pressable
                disabled={rate.isPending}
                onPress={submitRating}
                className="h-11 flex-1 items-center justify-center rounded-lg bg-[#005c23]"
              >
                <Text className="text-sm font-bold text-white">Submit</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}
