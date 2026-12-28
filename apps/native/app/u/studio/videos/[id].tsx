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
import { SafeAreaView } from "react-native-safe-area-context";

import { ScreenHeader } from "@/components/header";
import { useDeleteStudioVideo, useSaveStudioVideo, useStudioVideo } from "@/lib/hooks";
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

          <Text className="mt-4 text-[11px] text-muted">
            Thumbnails, player tags and the clip editor are on rallycasts.com/u/studio.
          </Text>

          <Pressable disabled={busy} onPress={confirmDelete} className="mt-6 items-center py-2">
            <Text className="text-sm font-semibold text-red-400">Delete video</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
