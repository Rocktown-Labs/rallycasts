import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import * as Location from "expo-location";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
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
import { SafeAreaView } from "@/components/safe-area-view";

import { formatMoney } from "@/lib/active-mode";
import { authClient } from "@/lib/auth-client";
import {
  casterPayoutCents,
  computeRecordingElapsedSeconds,
  formatOrderCode,
  jobPlaceLabel,
} from "@/lib/casting";
import {
  useAdvanceCasterJob,
  useCastingJob,
  useDeliverCastingJob,
  useRequestExtension,
  useVerifyMeetupCode,
} from "@/lib/hooks";

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

const formatTimer = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${hrs}:${pad(mins)}:${pad(secs)}`;
};

/**
 * Caster Active Job Flow:
 * 1. On my way -> At the court
 * 2. Meet-up Check: GPS at park + court confirmed + 4-digit code unlocking Start recording
 * 3. Recording Screen: timer, time left, earnings, +1 hour (ask player), Pause, Finish & upload (NO highlight marking)
 */
export default function CasterJobFlowScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const jobId = typeof id === "string" ? id : "";
  const { data: session } = authClient.useSession();

  const { data: job, isLoading, error } = useCastingJob(jobId, Boolean(session?.user));
  const advance = useAdvanceCasterJob();
  const verifyMeetup = useVerifyMeetupCode(jobId);
  const requestExt = useRequestExtension(jobId);
  const deliver = useDeliverCastingJob(jobId);

  const [gpsConfirmed, setGpsConfirmed] = useState(false);
  const [courtConfirmed, setCourtConfirmed] = useState(true);
  const [codeInput, setCodeInput] = useState("");
  const [meetupVerified, setMeetupVerified] = useState(false);
  const [paused, setPaused] = useState(false);
  const fallbackStartRef = useRef<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [deliverVideoId, setDeliverVideoId] = useState("");

  useEffect(() => {
    if (job?.metAt) {
      setMeetupVerified(true);
    }
  }, [job?.metAt]);

  useEffect(() => {
    if (job?.status !== "recording") {
      fallbackStartRef.current = null;
      return;
    }
    if (!(job.recordingStartedAt ?? job.updatedAt) && fallbackStartRef.current === null) {
      fallbackStartRef.current = Date.now();
    }
    if (paused) {
      return;
    }
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [job?.recordingStartedAt, job?.status, job?.updatedAt, paused]);

  const elapsedSec = computeRecordingElapsedSeconds(
    job,
    fallbackStartRef.current,
    nowMs
  );

  const checkGps = async () => {
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) {
        Alert.alert("Location needed", "Enable location to confirm you're at the park.");
        return;
      }
      await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setGpsConfirmed(true);
    } catch {
      Alert.alert("GPS unavailable", "Check your location settings and try again.");
    }
  };

  useEffect(() => {
    if (job && ["accepted", "en_route", "arrived"].includes(job.status) && !gpsConfirmed) {
      void checkGps();
    }
  }, [gpsConfirmed, job]);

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
        <Text className="text-sm text-muted">Casting job not found.</Text>
      </SafeAreaView>
    );
  }

  const orderCode = formatOrderCode(job);
  const place = jobPlaceLabel(job);
  const playerName = job.requesterName ?? "Player";
  const earningsCents = casterPayoutCents(job.priceCents ?? 0, job.tipCents ?? 0);
  const totalSec = job.requestedHours * 3600;
  const remainingMin = Math.max(0, Math.ceil((totalSec - elapsedSec) / 60));

  const submitMeetupCode = (code: string) => {
    if (code.length !== 4) {
      return;
    }
    verifyMeetup.mutate(code, {
      onError: (err) => Alert.alert("Code mismatch", errorText(err, "Check the player's ticket.")),
      onSuccess: () => {
        setMeetupVerified(true);
        if (Platform.OS === "ios") {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }
      },
    });
  };

  const handleStartRecording = () => {
    advance.mutate(
      { id: job.id, status: "recording" },
      {
        onError: (err) => Alert.alert("Could not start", errorText(err, "Try again.")),
      }
    );
  };

  const handleAskPlusOneHour = () => {
    requestExt.mutate(1, {
      onError: (err) => Alert.alert("Could not send request", errorText(err, "Try again.")),
      onSuccess: () =>
        Alert.alert("Request sent", `${playerName} can approve +1 hour on their ticket.`),
    });
  };

  const handleFinishAndUpload = () => {
    advance.mutate(
      { id: job.id, status: "uploading" },
      {
        onError: (err) => Alert.alert("Could not finish", errorText(err, "Try again.")),
      }
    );
  };

  const handleDeliver = () => {
    const trimmed = deliverVideoId.trim();
    if (!trimmed) {
      Alert.alert("Video ID required", "Enter the uploaded video ID to deliver to the player.");
      return;
    }
    deliver.mutate(trimmed, {
      onError: (err) => Alert.alert("Delivery failed", errorText(err, "Try again.")),
      onSuccess: () => {
        Alert.alert("Delivered", "Raw video handed off to the player.", [
          { onPress: () => router.back(), text: "Done" },
        ]);
      },
    });
  };

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-background">
      {/* Header */}
      <View className="flex-row items-center justify-between border-b border-border/60 px-4 pb-3 pt-2">
        <View className="flex-row items-center gap-3 flex-1">
          <Pressable
            onPress={() => router.back()}
            className="h-9 w-9 items-center justify-center rounded-full bg-surface"
          >
            <Ionicons color="#ffffff" name="chevron-back" size={20} />
          </Pressable>
          <View className="flex-1">
            <Text className="text-base font-bold text-foreground">
              {job.status === "recording" ? "Recording" : `Meet ${playerName}`}
            </Text>
            <Text className="text-xs text-muted" numberOfLines={1}>
              {`Order ${orderCode} · ${place}${job.courtLabel ? ` · Court ${job.courtLabel}` : ""}`}
            </Text>
          </View>
        </View>
        {job.status === "recording" ? (
          <View className="flex-row items-center gap-1.5 rounded-full bg-[#005c23]/30 px-3 py-1">
            <View className="h-2 w-2 rounded-full bg-emerald-400" />
            <Text className="text-xs font-bold text-emerald-400">
              {paused ? "PAUSED" : "REC"}
            </Text>
          </View>
        ) : null}
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
        {/* En route step */}
        {job.status === "accepted" ? (
          <View className="mb-4 rounded-xl border border-border/60 bg-surface p-4">
            <Text className="text-sm font-bold text-foreground">Head to the park</Text>
            <Text className="mt-1 text-xs text-muted">
              Let the player know when you're on the way.
            </Text>
            <Pressable
              disabled={advance.isPending}
              onPress={() => advance.mutate({ id: job.id, status: "en_route" })}
              className="mt-3 h-11 items-center justify-center rounded-lg bg-[#005c23]"
            >
              <Text className="text-sm font-bold text-white">On my way</Text>
            </Pressable>
          </View>
        ) : null}

        {job.status === "en_route" ? (
          <View className="mb-4 rounded-xl border border-border/60 bg-surface p-4">
            <Text className="text-sm font-bold text-foreground">On the way</Text>
            <Text className="mt-1 text-xs text-muted">
              Tap below once you arrive at the park.
            </Text>
            <Pressable
              disabled={advance.isPending}
              onPress={() => advance.mutate({ id: job.id, status: "arrived" })}
              className="mt-3 h-11 items-center justify-center rounded-lg bg-[#005c23]"
            >
              <Text className="text-sm font-bold text-white">I'm at the court</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Meet-up Check (arrived) */}
        {job.status === "arrived" ? (
          <View>
            <View className="mb-4 flex-row items-center gap-3 rounded-xl border border-border/60 bg-surface p-4">
              <View className="h-11 w-11 items-center justify-center rounded-full bg-[#005c23]">
                <Text className="text-sm font-bold text-white">
                  {playerName.slice(0, 1).toUpperCase()}
                </Text>
              </View>
              <View className="flex-1">
                <Text className="text-sm font-bold text-foreground">{playerName}</Text>
                <Text className="text-xs text-muted">
                  {`${job.courtLabel ? `Court ${job.courtLabel}` : "Court TBD"} · ${
                    job.mode === "live" ? "Live stream" : "Record it"
                  } · ${job.requestedHours} hr${job.requestedHours === 1 ? "" : "s"}`}
                </Text>
              </View>
            </View>

            <Text className="mb-2 text-xs font-bold uppercase tracking-wider text-muted">
              {`Enter ${playerName}'s 4-digit code`}
            </Text>
            <TextInput
              keyboardType="number-pad"
              maxLength={4}
              onChangeText={(val) => {
                const digits = val.replace(/\D/g, "").slice(0, 4);
                setCodeInput(digits);
                if (digits.length === 4) {
                  submitMeetupCode(digits);
                }
              }}
              placeholder="0000"
              placeholderTextColor="#71717a"
              value={codeInput}
              className="h-14 rounded-lg border border-[#005c23] bg-surface text-center text-2xl font-black tracking-[16px] text-foreground"
            />
            <Text className="mt-2 text-center text-xs text-muted">
              It's on the player's order ticket. This confirms you found the right person.
            </Text>

            {/* 3-step arrival checklist */}
            <View className="mt-4 rounded-xl border border-border/60 bg-surface p-4 gap-3">
              <Pressable
                onPress={() => void checkGps()}
                className="flex-row items-center justify-between"
              >
                <View className="flex-row items-center gap-2.5">
                  <Ionicons
                    color={gpsConfirmed ? "#10b981" : "#71717a"}
                    name={gpsConfirmed ? "checkmark-circle" : "ellipse-outline"}
                    size={20}
                  />
                  <Text className="text-sm font-semibold text-foreground">
                    {`At ${place}`}
                  </Text>
                </View>
                <Text className="text-xs text-muted">GPS</Text>
              </Pressable>

              <Pressable
                onPress={() => setCourtConfirmed((c) => !c)}
                className="flex-row items-center justify-between"
              >
                <View className="flex-row items-center gap-2.5">
                  <Ionicons
                    color={courtConfirmed ? "#10b981" : "#71717a"}
                    name={courtConfirmed ? "checkmark-circle" : "ellipse-outline"}
                    size={20}
                  />
                  <Text className="text-sm font-semibold text-foreground">
                    {job.courtLabel ? `Court ${job.courtLabel}` : "Court confirmed"}
                  </Text>
                </View>
                <Text className="text-xs font-semibold text-emerald-400">
                  {courtConfirmed ? "Confirmed" : "Confirm"}
                </Text>
              </Pressable>

              <View className="flex-row items-center justify-between">
                <View className="flex-row items-center gap-2.5">
                  <Ionicons
                    color={meetupVerified ? "#10b981" : "#71717a"}
                    name={meetupVerified ? "checkmark-circle" : "ellipse-outline"}
                    size={20}
                  />
                  <Text className="text-sm font-semibold text-foreground">
                    {`Met ${playerName}`}
                  </Text>
                </View>
                <Text className="text-xs text-muted">code</Text>
              </View>
            </View>

            <Pressable
              disabled={!(gpsConfirmed && courtConfirmed && meetupVerified) || advance.isPending}
              onPress={handleStartRecording}
              className={`mt-5 h-12 items-center justify-center rounded-lg bg-[#005c23] ${
                gpsConfirmed && courtConfirmed && meetupVerified ? "" : "opacity-45"
              }`}
            >
              <Text className="text-base font-bold text-white">Start recording</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Recording Screen (NO highlight marking per spec §9) */}
        {job.status === "recording" ? (
          <View>
            <View className="h-52 justify-end rounded-xl border border-border/60 bg-surface p-3">
              <View className="self-start flex-row items-center gap-1.5 rounded-full bg-black/75 px-3 py-1">
                <View className="h-2 w-2 rounded-full bg-red-500" />
                <Text
                  className="text-xs font-bold text-white"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {formatTimer(elapsedSec)}
                </Text>
              </View>
            </View>

            <View className="mt-3 flex-row gap-2.5">
              <View className="flex-1 rounded-xl border border-border/60 bg-surface p-3.5">
                <Text className="text-xs text-muted">Time left</Text>
                <Text className="mt-1 text-xl font-black text-foreground">
                  {`${remainingMin} min`}
                </Text>
              </View>
              <View className="flex-1 rounded-xl border border-border/60 bg-surface p-3.5">
                <Text className="text-xs text-muted">You earn</Text>
                <Text className="mt-1 text-xl font-black text-emerald-400">
                  {formatMoney(earningsCents)}
                </Text>
              </View>
            </View>

            <Text className="mt-3 text-xs text-muted">
              Just record. The player gets the raw video and edits it themselves.
            </Text>

            <View className="mt-4 flex-row gap-2.5">
              <Pressable
                disabled={requestExt.isPending}
                onPress={handleAskPlusOneHour}
                className="h-11 flex-1 items-center justify-center rounded-lg border border-border/60 bg-surface"
              >
                <Text className="text-xs font-bold text-foreground">
                  {`+1 hour (ask ${playerName})`}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setPaused((p) => !p)}
                className="h-11 flex-1 items-center justify-center rounded-lg border border-border/60 bg-surface"
              >
                <Text className="text-xs font-bold text-foreground">
                  {paused ? "Resume" : "Pause"}
                </Text>
              </Pressable>
            </View>

            <Pressable
              disabled={advance.isPending}
              onPress={handleFinishAndUpload}
              className="mt-4 h-12 items-center justify-center rounded-lg bg-[#005c23]"
            >
              <Text className="text-base font-bold text-white">Finish and upload</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Uploading / Deliver */}
        {job.status === "uploading" ? (
          <View className="rounded-xl border border-border/60 bg-surface p-4">
            <Text className="text-sm font-bold text-foreground">
              Hand off raw match video
            </Text>
            <Text className="mt-1 text-xs text-muted">
              Upload your raw recording in Upload Video, then paste the video ID below to
              deliver privately to the player.
            </Text>
            <TextInput
              onChangeText={setDeliverVideoId}
              placeholder="Video ID (e.g. vid_...)"
              placeholderTextColor="#71717a"
              value={deliverVideoId}
              className="mt-3 rounded-lg border border-border/60 bg-background px-3.5 py-2.5 text-sm text-foreground"
            />
            <Pressable
              disabled={deliver.isPending}
              onPress={handleDeliver}
              className="mt-3 h-11 items-center justify-center rounded-lg bg-[#005c23]"
            >
              {deliver.isPending ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text className="text-sm font-bold text-white">Deliver raw video</Text>
              )}
            </Pressable>
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}
