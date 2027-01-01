import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useVideoPlayer, VideoView } from "expo-video";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "@/components/safe-area-view";

import { authClient } from "@/lib/auth-client";
import { formatOrderCode, jobPlaceLabel } from "@/lib/casting";
import {
  buildPostableClips,
  clampClipRange,
  findNextRally,
  findPrevRally,
  formatClipTime,
  MIN_CLIP_SECONDS,
  partitionPublishTargets,
  replaceSuggestionSelection,
  shouldInitializePostSelection,
  suggestedRallies,
  VISIBILITY_CHOICES,
  type SavedClipItem,
  type Visibility,
} from "@/lib/clips";
import {
  pauseVideoPlayer,
  useAcceptSuggestedClip,
  useAnalyzeSuggestedClips,
  useCastingJob,
  useCreateClip,
  useDebouncedValue,
  usePauseOnBlur,
  usePublishSavedClip,
  usePublishVideo,
  useSearch,
  useSuggestedClips,
  useVideo,
  useVideoPlayback,
} from "@/lib/hooks";
import { resolveNativePlaybackUrl } from "@/lib/video-player";

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

const FILMSTRIP_BARS = 14;

/**
 * Native Clip Editor ("Clip it") & Post Sheet (Wave 1 spec §9 & §11.3, mockups v3).
 */
export default function NativeClipEditorScreen() {
  const router = useRouter();
  const { id, jobId, mode, suggestionId } = useLocalSearchParams<{
    id: string;
    jobId?: string;
    mode?: string;
    suggestionId?: string;
  }>();
  const videoId = typeof id === "string" ? id : "";
  const orderId = typeof jobId === "string" ? jobId : "";

  const { data: session } = authClient.useSession();
  const { data: videoData, isLoading: videoLoading } = useVideo(videoId);
  const { data: job } = useCastingJob(orderId, Boolean(orderId && session?.user));
  const { data: playbackData } = useVideoPlayback(
    videoId,
    Boolean(videoId && !job?.rawVideoToken && session?.user)
  );
  const { data: suggestedData } = useSuggestedClips(videoId, Boolean(videoId));
  const analyzeSuggestions = useAnalyzeSuggestedClips(videoId);

  const createClip = useCreateClip(videoId);
  const acceptSuggestion = useAcceptSuggestedClip(videoId);
  const publish = usePublishVideo(videoId);
  const publishSavedClip = usePublishSavedClip();

  const video = videoData;
  const durationSeconds = Math.max(
    60,
    video?.durationSeconds ?? job?.rawVideoDurationSeconds ?? 3600
  );
  const streamUrl =
    (playbackData?.playbackUrl?.trim() || "") ||
    (resolveNativePlaybackUrl(video, job?.rawVideoToken) ||
      (job?.rawVideoPlaybackId
        ? `https://stream.mux.com/${encodeURIComponent(job.rawVideoPlaybackId)}.m3u8${
            job.rawVideoToken ? `?token=${encodeURIComponent(job.rawVideoToken)}` : ""
          }`
        : ""));

  const player = useVideoPlayer(streamUrl, (instance) => {
    instance.loop = false;
  });

  usePauseOnBlur(player);

  const suggestions = suggestedData?.clips ?? [];
  const navigableSuggestions = useMemo(
    () => suggestedRallies(suggestions),
    [suggestions]
  );

  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(20);
  const [activeSuggestionId, setActiveSuggestionId] = useState<string | null>(
    typeof suggestionId === "string" ? suggestionId : null
  );
  const [savedClips, setSavedClips] = useState<SavedClipItem[]>([]);
  const [trackWidth, setTrackWidth] = useState(300);

  // Post sheet state
  const [postOpen, setPostOpen] = useState(mode === "post");

  useEffect(() => {
    if (postOpen) {
      pauseVideoPlayer(player);
    }
  }, [player, postOpen]);
  const [whatOpen, setWhatOpen] = useState(true);
  const [includeFullMatch, setIncludeFullMatch] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [postTitle, setPostTitle] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("public");
  const [tagOpen, setTagOpen] = useState(false);
  const [tagQuery, setTagQuery] = useState("");
  const debouncedTagQuery = useDebouncedValue(tagQuery, 250);
  const { data: playerSearch } = useSearch(debouncedTagQuery, "players");
  const [taggedUserIds, setTaggedUserIds] = useState<string[]>([]);

  // Initialize default title
  useEffect(() => {
    if (postTitle) {
      return;
    }
    const name = session?.user?.name?.split(" ")[0] ?? "Match";
    if (job) {
      const place = jobPlaceLabel(job);
      setPostTitle(
        `${name} at ${place}${job.courtLabel ? ` · Court ${job.courtLabel}` : ""}`
      );
    } else if (video?.title) {
      setPostTitle(video.title);
    }
  }, [job, postTitle, session?.user?.name, video?.title]);

  // Pre-load suggested clip if opened from a suggestion card (only when still unaccepted)
  useEffect(() => {
    if (!suggestionId || navigableSuggestions.length === 0) {
      return;
    }
    const match = navigableSuggestions.find((c) => c.id === suggestionId);
    if (match) {
      const clamped = clampClipRange(match.startSeconds, match.endSeconds, durationSeconds);
      setStartSec(clamped.startSeconds);
      setEndSec(clamped.endSeconds);
      setActiveSuggestionId(match.id);
    }
  }, [durationSeconds, navigableSuggestions, suggestionId]);

  // Pre-select accepted suggestions + saved clips once when Post sheet opens
  const allPostableClips = useMemo(
    () => buildPostableClips(savedClips, suggestions),
    [savedClips, suggestions]
  );

  const hasInitializedPostSelectionRef = useRef(false);
  useEffect(() => {
    if (!postOpen) {
      hasInitializedPostSelectionRef.current = false;
      return;
    }
    if (
      shouldInitializePostSelection({
        clipCount: allPostableClips.length,
        hasInitialized: hasInitializedPostSelectionRef.current,
        postOpen,
      })
    ) {
      hasInitializedPostSelectionRef.current = true;
      setSelectedIds((prev) =>
        prev.length > 0 ? prev : allPostableClips.map((c) => c.id)
      );
    }
  }, [allPostableClips, postOpen]);

  const setRange = (nextStart: number, nextEnd: number) => {
    const clamped = clampClipRange(nextStart, nextEnd, durationSeconds);
    setStartSec(clamped.startSeconds);
    setEndSec(clamped.endSeconds);
    if (streamUrl) {
      player.currentTime = clamped.startSeconds;
    }
  };

  // Dragging handles for start & end on the filmstrip
  const startDragRef = useRef(0);
  const startPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          startDragRef.current = startSec;
        },
        onPanResponderMove: (_, gesture) => {
          const deltaSec = Math.round((gesture.dx / Math.max(1, trackWidth)) * durationSeconds);
          setRange(startDragRef.current + deltaSec, endSec);
        },
      }),
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [durationSeconds, endSec, startSec, trackWidth]
  );

  const endDragRef = useRef(0);
  const endPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          endDragRef.current = endSec;
        },
        onPanResponderMove: (_, gesture) => {
          const deltaSec = Math.round((gesture.dx / Math.max(1, trackWidth)) * durationSeconds);
          setRange(startSec, endDragRef.current + deltaSec);
        },
      }),
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [durationSeconds, endSec, startSec, trackWidth]
  );

  const jumpPrevRally = () => {
    const prev = findPrevRally(navigableSuggestions, startSec);
    if (!prev) {
      return;
    }
    setActiveSuggestionId(prev.id);
    setRange(prev.startSeconds, prev.endSeconds);
  };

  const jumpNextRally = () => {
    const next = findNextRally(navigableSuggestions, startSec);
    if (!next) {
      return;
    }
    setActiveSuggestionId(next.id);
    setRange(next.startSeconds, next.endSeconds);
  };

  const handleSaveClip = async () => {
    const title =
      suggestions.find((s) => s.id === activeSuggestionId)?.label ??
      `Clip ${savedClips.length + 1}`;
    try {
      if (activeSuggestionId) {
        const res = await acceptSuggestion.mutateAsync({
          clipId: activeSuggestionId,
          endSeconds: endSec,
          startSeconds: startSec,
          title,
          visibility: "private",
        });
        setSavedClips((prev) => [
          ...prev,
          {
            durationSeconds: endSec - startSec,
            endSeconds: endSec,
            id: res.video.id,
            startSeconds: startSec,
            suggestionId: activeSuggestionId,
            title: res.video.title || title,
          },
        ]);
        setSelectedIds((prev) =>
          replaceSuggestionSelection(prev, activeSuggestionId, res.video.id)
        );
        setActiveSuggestionId(null);
      } else {
        const res = await createClip.mutateAsync({
          endTime: endSec,
          startTime: startSec,
          title,
          visibility: "private",
        });
        setSavedClips((prev) => [
          ...prev,
          {
            durationSeconds: endSec - startSec,
            endSeconds: endSec,
            id: res.video.id,
            playbackId: res.video.playbackId,
            startSeconds: startSec,
            title: res.video.title || title,
          },
        ]);
        setSelectedIds((prev) => [...prev, res.video.id]);
      }
      Alert.alert("Clip saved", `${title} (${formatClipTime(endSec - startSec)})`);
    } catch (err) {
      Alert.alert("Could not save clip", errorText(err, "Try again."));
    }
  };

  const handlePublish = async () => {
    const trimmed = postTitle.trim();
    if (!trimmed) {
      Alert.alert("Title required", "Add a title before posting.");
      return;
    }
    const {
      publishMode,
      savedClipVideoIds,
      shouldPublishMain,
      suggestionIds,
    } = partitionPublishTargets(selectedIds, allPostableClips, includeFullMatch);

    try {
      const tagPayload = taggedUserIds.length > 0 ? taggedUserIds : undefined;
      await Promise.all([
        ...(shouldPublishMain && publishMode
          ? [
              publish.mutateAsync({
                clipIds: suggestionIds.length > 0 ? suggestionIds : undefined,
                includeFullMatch,
                mode: publishMode,
                taggedUserIds: tagPayload,
                title: trimmed,
                visibility,
              }),
            ]
          : []),
        ...savedClipVideoIds.map((clipVideoId) =>
          publishSavedClip.mutateAsync({
            clipVideoId,
            publish: true,
            taggedUserIds: tagPayload,
            title: trimmed,
            visibility,
          })
        ),
      ]);
      setPostOpen(false);
      Alert.alert("Posted!", "Your videos are now on your channel.", [
        { onPress: () => router.replace(`/videos/${videoId}` as never), text: "View" },
      ]);
    } catch (err) {
      Alert.alert("Could not post", errorText(err, "Try again."));
    }
  };

  const leftPct = (startSec / durationSeconds) * 100;
  const widthPct = Math.max(4, ((endSec - startSec) / durationSeconds) * 100);
  const selectedClipCount = selectedIds.length;
  const totalPosts = (includeFullMatch ? 1 : 0) + selectedClipCount;

  const whatSummary = [
    includeFullMatch ? "Full match" : null,
    selectedClipCount > 0
      ? `${selectedClipCount} clip${selectedClipCount === 1 ? "" : "s"}`
      : null,
  ]
    .filter(Boolean)
    .join(", ") || "Nothing selected";

  if (videoLoading) {
    return (
      <SafeAreaView edges={["top"]} className="flex-1 bg-background">
        <ActivityIndicator className="mt-16" color="#10b981" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-background">
      {/* Header */}
      <View className="flex-row items-center justify-between border-b border-border/60 px-4 pb-3 pt-2">
        <View className="flex-row items-center gap-3 flex-1">
          <Pressable
            accessibilityLabel="Close"
            accessibilityRole="button"
            onPress={() => router.back()}
            className="h-9 w-9 items-center justify-center rounded-full border border-border/70 bg-surface"
          >
            <Ionicons color="#ffffff" name="close" size={20} />
          </Pressable>
          <View className="flex-1">
            <Text className="text-base font-bold text-foreground">Clip it</Text>
            <Text className="text-xs text-muted" numberOfLines={1}>
              {`${job ? `From ${formatOrderCode(job)} · ` : ""}${formatClipTime(durationSeconds)}`}
            </Text>
          </View>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => setPostOpen(true)}
          className="rounded-lg px-3 py-1.5"
        >
          <Text className="text-sm font-bold text-emerald-400">Done</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
        {/* Video Player */}
        <View className="overflow-hidden rounded-xl border border-border/60 bg-black">
          {streamUrl ? (
            <VideoView
              nativeControls
              player={player}
              style={{ height: 210, width: "100%" }}
            />
          ) : (
            <View className="h-52 items-center justify-center bg-[#005c23]/15">
              <Ionicons color="#10b981" name="play-circle" size={44} />
            </View>
          )}
          <View className="absolute bottom-2 right-2 rounded-md bg-black/75 px-2 py-0.5">
            <Text
              className="text-[11px] font-bold text-white"
              style={{ fontVariant: ["tabular-nums"] }}
            >
              {`${formatClipTime(startSec)} / ${formatClipTime(durationSeconds)}`}
            </Text>
          </View>
        </View>

        {/* Timeline filmstrip with trim/drag handles */}
        <View
          onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}
          className="mt-4 h-16 justify-center overflow-hidden rounded-xl border border-border/60 bg-surface"
        >
          <View className="flex-row h-full w-full">
            {Array.from({ length: FILMSTRIP_BARS }, (_, i) => (
              <View
                // oxlint-disable-next-line no-array-index-key -- Fixed visual filmstrip bars.
                key={i}
                className="flex-1 border-r border-background/60 bg-[#005c23]/25"
              />
            ))}
          </View>

          {/* Selection overlay + handles */}
          <View
            className="absolute bottom-0 top-0 border-2 border-emerald-400 bg-[#005c23]/30"
            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
          >
            <View
              {...startPan.panHandlers}
              className="absolute -left-2 bottom-1 top-1 w-4 items-center justify-center rounded-full bg-white"
            />
            <View
              {...endPan.panHandlers}
              className="absolute -right-2 bottom-1 top-1 w-4 items-center justify-center rounded-full bg-white"
            />
          </View>
        </View>

        {/* Start / End pickers */}
        <View className="mt-3 flex-row gap-2.5">
          <View className="flex-1 flex-row items-center justify-between rounded-xl border border-border/60 bg-surface p-3">
            <View>
              <Text className="text-[11px] text-muted">Start</Text>
              <Text
                className="text-sm font-bold text-foreground"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                {formatClipTime(startSec)}
              </Text>
            </View>
            <View className="flex-row gap-1">
              <Pressable
                onPress={() => setRange(startSec - 5, endSec)}
                className="h-8 w-8 items-center justify-center rounded-lg border border-border/60 bg-background"
              >
                <Text className="font-bold text-foreground">−</Text>
              </Pressable>
              <Pressable
                onPress={() =>
                  setRange(Math.min(startSec + 5, endSec - MIN_CLIP_SECONDS), endSec)
                }
                className="h-8 w-8 items-center justify-center rounded-lg border border-border/60 bg-background"
              >
                <Text className="font-bold text-foreground">+</Text>
              </Pressable>
            </View>
          </View>

          <View className="flex-1 flex-row items-center justify-between rounded-xl border border-border/60 bg-surface p-3">
            <View>
              <Text className="text-[11px] text-muted">End</Text>
              <Text
                className="text-sm font-bold text-foreground"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                {formatClipTime(endSec)}
              </Text>
            </View>
            <View className="flex-row gap-1">
              <Pressable
                onPress={() =>
                  setRange(startSec, Math.max(startSec + MIN_CLIP_SECONDS, endSec - 5))
                }
                className="h-8 w-8 items-center justify-center rounded-lg border border-border/60 bg-background"
              >
                <Text className="font-bold text-foreground">−</Text>
              </Pressable>
              <Pressable
                onPress={() => setRange(startSec, endSec + 5)}
                className="h-8 w-8 items-center justify-center rounded-lg border border-border/60 bg-background"
              >
                <Text className="font-bold text-foreground">+</Text>
              </Pressable>
            </View>
          </View>
        </View>

        <Text className="mt-2 text-xs text-muted">
          {`Clip length ${formatClipTime(endSec - startSec)}${
            navigableSuggestions.length > 0 ? " · ▲ Recommended marks" : ""
          }`}
        </Text>

        {/* Prev rally | Next rally */}
        {navigableSuggestions.length > 0 ? (
          <View className="mt-3 flex-row gap-2.5">
            <Pressable
              onPress={jumpPrevRally}
              className="h-11 flex-1 items-center justify-center rounded-lg border border-border/60 bg-surface active:opacity-80"
            >
              <Text className="text-sm font-semibold text-foreground">◀ Prev rally</Text>
            </Pressable>
            <Pressable
              onPress={jumpNextRally}
              className="h-11 flex-1 items-center justify-center rounded-lg border border-border/60 bg-surface active:opacity-80"
            >
              <Text className="text-sm font-semibold text-foreground">Next rally ▶</Text>
            </Pressable>
          </View>
        ) : suggestedData?.status === "pending" ? (
          <View className="mt-3 flex-row items-center gap-2 rounded-xl border border-border/60 bg-surface px-3.5 py-2.5">
            <ActivityIndicator color="#10b981" size="small" />
            <Text className="text-xs font-medium text-muted">
              Finding best rallies...
            </Text>
          </View>
        ) : suggestedData?.status === "none" || suggestedData?.status === "failed" ? (
          <Pressable
            accessibilityRole="button"
            disabled={analyzeSuggestions.isPending}
            onPress={() => analyzeSuggestions.mutate()}
            className="mt-3 flex-row items-center justify-center gap-2 rounded-lg border border-border/60 bg-surface py-2.5 active:opacity-80"
          >
            {analyzeSuggestions.isPending ? (
              <ActivityIndicator color="#10b981" size="small" />
            ) : (
              <Ionicons color="#10b981" name="sparkles-outline" size={16} />
            )}
            <Text className="text-sm font-semibold text-foreground">
              Find recommended clips
            </Text>
          </Pressable>
        ) : null}

        {/* Save clip button */}
        <Pressable
          disabled={createClip.isPending || acceptSuggestion.isPending}
          onPress={() => void handleSaveClip()}
          className="mt-4 h-12 items-center justify-center rounded-lg bg-[#005c23] active:opacity-90"
        >
          {createClip.isPending || acceptSuggestion.isPending ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <Text className="text-base font-bold text-white">+ Save this clip</Text>
          )}
        </Pressable>

        {/* Saved clips list */}
        <Text className="mb-2 mt-6 text-xs font-bold uppercase tracking-wider text-muted">
          {`Your clips · ${savedClips.length}`}
        </Text>
        {savedClips.length === 0 ? (
          <Text className="text-xs text-muted">
            Trim a rally above and tap Save this clip.
          </Text>
        ) : (
          <View className="gap-2">
            {savedClips.map((item) => (
              <Pressable
                key={item.id}
                onPress={() => setRange(item.startSeconds, item.endSeconds)}
                className="flex-row items-center gap-3 rounded-xl border border-border/60 bg-surface p-3"
              >
                <View className="h-11 w-16 items-center justify-center rounded-lg bg-[#005c23]/25">
                  <Ionicons color="#10b981" name="film-outline" size={18} />
                </View>
                <View className="flex-1">
                  <Text className="text-sm font-bold text-foreground">{item.title}</Text>
                  <Text className="text-xs text-muted">
                    {`${formatClipTime(item.startSeconds)} · ${formatClipTime(
                      item.durationSeconds
                    )}`}
                  </Text>
                </View>
                <Ionicons color="#9ca3af" name="ellipsis-horizontal" size={18} />
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>

      {/* Post Sheet Modal */}
      <Modal
        animationType="slide"
        onRequestClose={() => setPostOpen(false)}
        presentationStyle="pageSheet"
        visible={postOpen}
      >
        <View className="flex-1 bg-background p-4 pt-6">
          <View className="mb-4 flex-row items-center gap-3">
            <Pressable
              onPress={() => setPostOpen(false)}
              className="h-9 w-9 items-center justify-center rounded-full border border-border/70 bg-surface"
            >
              <Ionicons color="#ffffff" name="chevron-back" size={20} />
            </Pressable>
            <View>
              <Text className="text-base font-bold text-foreground">Post</Text>
              <Text className="text-xs text-muted">To your channel</Text>
            </View>
          </View>

          <ScrollView keyboardShouldPersistTaps="handled">
            {/* WHAT TO POST checkbox dropdown */}
            <View className="mb-2 flex-row items-center justify-between">
              <Text className="text-xs font-bold uppercase tracking-wider text-muted">
                What to post
              </Text>
              {allPostableClips.length > 0 ? (
                <Pressable
                  onPress={() =>
                    setSelectedIds((prev) =>
                      prev.length === allPostableClips.length
                        ? []
                        : allPostableClips.map((c) => c.id)
                    )
                  }
                >
                  <Text className="text-xs font-semibold text-emerald-400">
                    {selectedIds.length === allPostableClips.length
                      ? "Deselect all"
                      : "Select all"}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            <Pressable
              onPress={() => setWhatOpen((o) => !o)}
              className="flex-row items-center justify-between rounded-lg border border-[#005c23] bg-surface px-4 py-3"
            >
              <Text className="text-sm font-bold text-foreground">{whatSummary}</Text>
              <Ionicons
                color="#9ca3af"
                name={whatOpen ? "chevron-up" : "chevron-down"}
                size={18}
              />
            </Pressable>
            {whatOpen ? (
              <View className="mt-2 overflow-hidden rounded-xl border border-border/60 bg-surface">
                <Pressable
                  onPress={() => setIncludeFullMatch((v) => !v)}
                  className="flex-row items-center gap-3 border-b border-border/40 px-4 py-3"
                >
                  <View
                    className={`h-5 w-5 items-center justify-center rounded border ${
                      includeFullMatch
                        ? "border-[#005c23] bg-[#005c23]"
                        : "border-border"
                    }`}
                  >
                    {includeFullMatch ? (
                      <Ionicons color="#ffffff" name="checkmark" size={14} />
                    ) : null}
                  </View>
                  <Text className="text-sm font-semibold text-foreground">
                    {`Full match · ${formatClipTime(durationSeconds)}`}
                  </Text>
                </Pressable>

                {allPostableClips.map((clip) => {
                  const checked = selectedIds.includes(clip.id);
                  return (
                    <Pressable
                      key={clip.id}
                      onPress={() =>
                        setSelectedIds((prev) =>
                          checked
                            ? prev.filter((cid) => cid !== clip.id)
                            : [...prev, clip.id]
                        )
                      }
                      className="flex-row items-center gap-3 border-b border-border/40 px-4 py-3 last:border-b-0"
                    >
                      <View
                        className={`h-5 w-5 items-center justify-center rounded border ${
                          checked
                            ? "border-[#005c23] bg-[#005c23]"
                            : "border-border"
                        }`}
                      >
                        {checked ? (
                          <Ionicons color="#ffffff" name="checkmark" size={14} />
                        ) : null}
                      </View>
                      <Text className="text-sm font-semibold text-foreground">
                        {`${clip.title} · ${formatClipTime(clip.durationSeconds)}`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            {/* TITLE */}
            <Text className="mb-2 mt-5 text-xs font-bold uppercase tracking-wider text-muted">
              Title
            </Text>
            <TextInput
              onChangeText={setPostTitle}
              placeholder="Match title..."
              placeholderTextColor="#71717a"
              value={postTitle}
              className="rounded-lg border border-border/60 bg-surface px-3.5 py-3 text-sm font-semibold text-foreground"
            />

            {/* WHO CAN WATCH */}
            <Text className="mb-2 mt-5 text-xs font-bold uppercase tracking-wider text-muted">
              Who can watch
            </Text>
            <View className="flex-row rounded-lg border border-border/60 bg-surface p-1">
              {VISIBILITY_CHOICES.map((option) => {
                const active = visibility === option.value;
                return (
                  <Pressable
                    key={option.value}
                    onPress={() => setVisibility(option.value)}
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

            {/* Tag players accordion */}
            <Pressable
              onPress={() => setTagOpen((t) => !t)}
              className="mt-4 flex-row items-center justify-between rounded-xl border border-border/60 bg-surface px-4 py-3"
            >
              <Text className="text-sm font-semibold text-foreground">
                {taggedUserIds.length > 0
                  ? `Tag players (${taggedUserIds.length})`
                  : "Tag players"}
              </Text>
              <Text className="text-xs text-muted">Optional ▾</Text>
            </Pressable>
            {tagOpen ? (
              <View className="mt-2 rounded-xl border border-border/60 bg-surface p-3">
                <TextInput
                  onChangeText={setTagQuery}
                  placeholder="Search players..."
                  placeholderTextColor="#71717a"
                  value={tagQuery}
                  className="rounded-lg border border-border/60 bg-background px-3 py-2 text-sm text-foreground"
                />
                {(playerSearch?.players ?? []).slice(0, 5).map((p) => {
                  const tagged = taggedUserIds.includes(p.id);
                  return (
                    <Pressable
                      key={p.id}
                      onPress={() =>
                        setTaggedUserIds((prev) =>
                          tagged ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                        )
                      }
                      className="flex-row items-center justify-between border-b border-border/40 py-2.5"
                    >
                      <Text className="text-sm text-foreground">{p.name}</Text>
                      <Ionicons
                        color={tagged ? "#10b981" : "#71717a"}
                        name={tagged ? "checkbox" : "square-outline"}
                        size={18}
                      />
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            <Pressable
              disabled={publish.isPending || publishSavedClip.isPending || totalPosts === 0}
              onPress={() => void handlePublish()}
              className={`mt-6 h-12 items-center justify-center rounded-lg bg-[#005c23] ${
                totalPosts === 0 ? "opacity-45" : ""
              }`}
            >
              {publish.isPending || publishSavedClip.isPending ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text className="text-base font-bold text-white">
                  {`Post ${totalPosts} video${totalPosts === 1 ? "" : "s"}`}
                </Text>
              )}
            </Pressable>
          </ScrollView>
        </View>
      </Modal>
    </SafeAreaView>
  );
}
