import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Share,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "@/components/safe-area-view";

import { ScreenHeader } from "@/components/header";
import { formatClipTime, visibleSuggestions } from "@/lib/clips";
import {
  useAnalyzeSuggestedClips,
  useDeleteStudioVideo,
  useSaveStudioVideo,
  useStudioVideo,
  useSuggestedClips,
} from "@/lib/hooks";
import {
  isPublishable,
  MAX_VIDEO_DESCRIPTION,
  MAX_VIDEO_TITLE,
  studioDraftError,
  studioStatus,
  VISIBILITY_OPTIONS,
  type StudioDraft,
} from "@/lib/studio";

const inputClass =
  "rounded-lg border border-border/60 bg-background px-3.5 py-2.5 text-sm text-foreground";

/** Edit one video, the phone version of /u/studio/videos/:id. */
export default function StudioVideoScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const videoId = typeof id === "string" ? id : "";
  const { data: video, error, isLoading } = useStudioVideo(videoId);
  const save = useSaveStudioVideo(videoId);
  const remove = useDeleteStudioVideo(videoId);
  const isClip = Boolean(video?.sourceVideoId);
  const { data: suggestedData } = useSuggestedClips(
    videoId,
    Boolean(video && !isClip)
  );
  const analyzeSuggestions = useAnalyzeSuggestedClips(videoId);
  const [draft, setDraft] = useState<StudioDraft | null>(null);

  useEffect(() => {
    if (video && !draft) {
      setDraft({
        description: video.description ?? "",
        title: video.title,
        visibility: video.visibility ?? "public",
      });
    }
  }, [draft, video]);

  if (isLoading || (!error && (!video || !draft))) {
    return (
      <SafeAreaView edges={["top"]} className="flex-1 bg-background">
        <ScreenHeader showBack title="Edit video" />
        <ActivityIndicator className="mt-10" color="#10b981" />
      </SafeAreaView>
    );
  }

  if (!video || !draft) {
    return (
      <SafeAreaView edges={["top"]} className="flex-1 bg-background">
        <ScreenHeader showBack title="Edit video" />
        <Text className="m-4 text-sm text-muted">
          This video is gone or isn't yours to edit.
        </Text>
      </SafeAreaView>
    );
  }

  const status = studioStatus(video);
  const published = Boolean(video.publishedAt);
  const publishable = isPublishable(video);
  const busy = save.isPending || remove.isPending;
  const watchUrl = `https://rallycasts.com/videos/${video.id}`;
  const suggestions = visibleSuggestions(suggestedData?.clips ?? []);
  const suggestionsPending =
    suggestedData?.status === "pending" ||
    video.clipSuggestionsStatus === "pending";

  const submit = (publish?: boolean) => {
    const problem = studioDraftError(draft);
    if (problem) {
      Alert.alert("Check your video", problem);
      return;
    }
    save.mutate(
      { draft, publish },
      {
        onError: (failure) =>
          Alert.alert("Could not save", failure instanceof Error ? failure.message : "Try again."),
        onSuccess: () => {
          if (publish) {
            Alert.alert("Published", "Your video is live on RallyCasts.", [
              { onPress: () => void Share.share({ message: watchUrl, url: watchUrl }), text: "Share" },
              { onPress: () => router.push(`/videos/${video.id}` as never), text: "Watch" },
            ]);
          } else {
            Alert.alert("Saved", "Your changes are saved.");
          }
        },
      }
    );
  };

  const confirmDelete = () =>
    Alert.alert("Delete this video?", "It is removed from RallyCasts for everyone.", [
      { style: "cancel", text: "Keep it" },
      {
        onPress: () =>
          remove.mutate(undefined, {
            onError: (failure) =>
              Alert.alert("Could not delete", failure instanceof Error ? failure.message : "Try again."),
            onSuccess: () => router.replace("/u/studio" as never),
          }),
        style: "destructive",
        text: "Delete",
      },
    ]);

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-background">
      <ScreenHeader showBack title="Edit video" subtitle={status.label} />
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        className="flex-1"
      >
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
          <View className="mb-4 overflow-hidden rounded-xl border border-border/60 bg-surface">
            {video.thumbnailUrl ? (
              <Image
                source={{ uri: video.thumbnailUrl }}
                style={{ aspectRatio: 16 / 9, width: "100%" }}
                contentFit="cover"
              />
            ) : (
              <View className="aspect-video items-center justify-center">
                <ActivityIndicator color="#10b981" />
                <Text className="mt-2 text-xs text-muted">Processing your video</Text>
              </View>
            )}
          </View>

          <Text className="mb-1 text-xs font-semibold text-muted">Title</Text>
          <TextInput
            accessibilityLabel="Title"
            value={draft.title}
            onChangeText={(title) => setDraft({ ...draft, title })}
            maxLength={MAX_VIDEO_TITLE}
            className={inputClass}
          />

          <Text className="mb-1 mt-4 text-xs font-semibold text-muted">Description</Text>
          <TextInput
            accessibilityLabel="Description"
            value={draft.description}
            onChangeText={(description) => setDraft({ ...draft, description })}
            multiline
            maxLength={MAX_VIDEO_DESCRIPTION}
            textAlignVertical="top"
            className={`${inputClass} min-h-24`}
          />

          <Text className="mb-2 mt-4 text-xs font-semibold text-muted">Who can watch</Text>
          <View className="gap-2">
            {VISIBILITY_OPTIONS.map((option) => {
              const active = draft.visibility === option.value;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active }}
                  onPress={() => setDraft({ ...draft, visibility: option.value })}
                  className={`flex-row items-center justify-between rounded-xl border p-3.5 ${active ? "border-[#005c23] bg-[#005c23]/15" : "border-border/60 bg-surface"}`}
                >
                  <View>
                    <Text className="text-sm font-bold text-foreground">{option.label}</Text>
                    <Text className="text-[11px] text-muted">{option.description}</Text>
                  </View>
                  {active ? <Ionicons name="checkmark-circle" size={18} color="#10b981" /> : null}
                </Pressable>
              );
            })}
          </View>

          {!published ? (
            <Pressable
              disabled={busy || !publishable}
              onPress={() => submit(true)}
              className={`mt-6 items-center rounded-lg bg-[#005c23] py-3.5 active:opacity-90 ${busy || !publishable ? "opacity-50" : ""}`}
            >
              <Text className="text-sm font-bold text-white">
                {publishable ? "Publish" : "Publish when processing finishes"}
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            disabled={busy}
            onPress={() => submit()}
            className={`mt-3 items-center rounded-lg py-3.5 active:opacity-90 ${published ? "bg-[#005c23]" : "border border-border/60"}`}
          >
            {save.isPending ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text className={`text-sm font-bold ${published ? "text-white" : "text-foreground"}`}>
                Save changes
              </Text>
            )}
          </Pressable>

          {published ? (
            <Pressable
              onPress={() => router.push(`/videos/${video.id}` as never)}
              className="mt-3 items-center rounded-lg border border-border/60 py-3 active:opacity-80"
            >
              <Text className="text-sm font-semibold text-foreground">Watch</Text>
            </Pressable>
          ) : null}

          {!isClip ? (
            <View className="mt-5 rounded-xl border border-border/60 bg-surface p-4">
              <View className="flex-row items-center justify-between">
                <Text className="text-sm font-bold text-foreground">
                  AI Suggested Clips
                </Text>
                {suggestions.length > 0 ? (
                  <View className="rounded-full bg-[#005c23]/20 px-2.5 py-0.5">
                    <Text className="text-[11px] font-bold text-emerald-400">
                      {suggestions.length} rallies
                    </Text>
                  </View>
                ) : null}
              </View>

              {suggestionsPending ? (
                <View className="mt-3 flex-row items-center gap-2.5">
                  <ActivityIndicator color="#10b981" size="small" />
                  <Text className="text-xs text-muted">
                    Finding your best rallies...
                  </Text>
                </View>
              ) : suggestions.length > 0 ? (
                <View className="mt-3 gap-2">
                  {suggestions.map((clip) => {
                    const acceptedClipId =
                      clip.status === "accepted" ? clip.clipVideoId : null;
                    return (
                      <Pressable
                        key={clip.id}
                        accessibilityRole="button"
                        onPress={() =>
                          router.push(
                            (acceptedClipId
                              ? `/videos/${acceptedClipId}`
                              : `/videos/${video.id}/clips?suggestionId=${clip.id}`) as never
                          )
                        }
                        className="flex-row items-center justify-between rounded-xl border border-border/60 bg-background px-3.5 py-2.5 active:opacity-80"
                      >
                        <View className="flex-1 pr-2">
                          <Text className="text-sm font-semibold text-foreground" numberOfLines={1}>
                            {clip.label || "Rally highlight"}
                          </Text>
                          <Text
                            className="mt-0.5 text-xs text-muted"
                            style={{ fontVariant: ["tabular-nums"] }}
                          >
                            {`${formatClipTime(clip.startSeconds)} – ${formatClipTime(clip.endSeconds)}`}
                          </Text>
                        </View>
                        {acceptedClipId ? (
                          <View className="flex-row items-center gap-1">
                            <Text className="text-xs font-semibold text-emerald-400">
                              View clip
                            </Text>
                            <Ionicons color="#10b981" name="chevron-forward" size={16} />
                          </View>
                        ) : (
                          <Ionicons color="#10b981" name="cut-outline" size={18} />
                        )}
                      </Pressable>
                    );
                  })}
                </View>
              ) : video.status === "ready" ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={analyzeSuggestions.isPending}
                  onPress={() => analyzeSuggestions.mutate()}
                  className="mt-3 flex-row items-center justify-center gap-2 rounded-lg border border-border/60 bg-background py-2.5 active:opacity-80"
                >
                  {analyzeSuggestions.isPending ? (
                    <ActivityIndicator color="#10b981" size="small" />
                  ) : (
                    <Ionicons color="#10b981" name="sparkles-outline" size={16} />
                  )}
                  <Text className="text-sm font-semibold text-foreground">
                    Find rallies with AI
                  </Text>
                </Pressable>
              ) : (
                <Text className="mt-2 text-xs text-muted">
                  AI rally suggestions start once your video finishes processing.
                </Text>
              )}

              {video.status === "ready" ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push(`/videos/${video.id}/clips` as never)}
                  className="mt-3 items-center rounded-lg bg-[#005c23] py-3 active:opacity-90"
                >
                  <Text className="text-sm font-bold text-white">
                    Open Clip it editor
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          <Pressable disabled={busy} onPress={confirmDelete} className="mt-6 items-center py-2">
            <Text className="text-sm font-semibold text-red-400">Delete video</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
