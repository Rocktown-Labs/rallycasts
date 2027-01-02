import { Ionicons } from "@expo/vector-icons";
import { useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import { useRouter } from "expo-router";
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

import { readApiJson } from "@/lib/api";
import { apiClient } from "@/lib/api-client";
import { authClient } from "@/lib/auth-client";
import {
  formatDuration,
  formatFileSize,
  MAX_TITLE_LENGTH,
  titleFromFileName,
} from "@/lib/video-upload";
import {
  putVideoFile,
  UPLOAD_CANCELED,
  type UploadHandle,
} from "@/lib/video-upload-transfer";

type Visibility = "public" | "friends" | "private";

const VISIBILITY: { label: string; value: Visibility }[] = [
  { label: "Public", value: "public" },
  { label: "Friends", value: "friends" },
  { label: "Only me", value: "private" },
];

interface PickedVideo {
  durationMs: number | null;
  fileName: string | null;
  mimeType: string;
  size: number | null;
  uri: string;
}

type Stage =
  | { kind: "idle" }
  | { kind: "uploading"; progress: number }
  | { kind: "done"; videoId: string };

const tap = () => {
  if (Platform.OS === "ios") {
    void Haptics.selectionAsync();
  }
};

/**
 * Upload a video from the phone: pick it, name it, choose who sees it, and
 * send it. Mux processes it after; the video page plays it once ready.
 */
export default function UploadVideoScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: session } = authClient.useSession();
  const [picked, setPicked] = useState<PickedVideo | null>(null);
  const [title, setTitle] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("public");
  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const upload = useRef<UploadHandle | null>(null);
  const mounted = useRef(true);

  // Leaving the screen stops the upload, so nothing updates a closed screen.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      upload.current?.cancel();
    };
  }, []);

  const uploading = stage.kind === "uploading";

  const choose = async (source: "library" | "camera") => {
    tap();
    const permission =
      source === "camera"
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(
        source === "camera" ? "Camera is off" : "Photos are off",
        "Turn access on in Settings to add a video."
      );
      return;
    }
    const options: ImagePicker.ImagePickerOptions = {
      allowsEditing: true,
      mediaTypes: ["videos"],
      videoQuality: ImagePicker.UIImagePickerControllerQualityType.High,
    };
    const result =
      source === "camera"
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);
    const asset = result.canceled ? null : result.assets[0];
    if (!asset) {
      return;
    }
    setPicked({
      durationMs: asset.duration ?? null,
      fileName: asset.fileName ?? null,
      mimeType: asset.mimeType ?? "video/mp4",
      size: asset.fileSize ?? null,
      uri: asset.uri,
    });
    setStage({ kind: "idle" });
    if (!title.trim()) {
      setTitle(titleFromFileName(asset.fileName));
    }
  };

  const send = async () => {
    if (!picked || !title.trim()) {
      return;
    }
    tap();
    setStage({ kind: "uploading", progress: 0 });
    try {
      const draft = await readApiJson<{
        uploadUrl: string;
        video: { id: string };
      }>(
        apiClient.api.v1.upload.mux.$post({
          json: { mediaType: "video", title: title.trim(), visibility },
        })
      );
      const handle = putVideoFile({
        mimeType: picked.mimeType,
        onProgress: (progress) =>
          setStage((current) =>
            current.kind === "uploading" ? { ...current, progress } : current
          ),
        uploadUrl: draft.uploadUrl,
        uri: picked.uri,
        videoId: draft.video.id,
      });
      upload.current = handle;
      await handle.done;
      upload.current = null;
      void queryClient.invalidateQueries({ queryKey: ["videos"] });
      if (!mounted.current) {
        return;
      }
      if (Platform.OS === "ios") {
        void Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success
        );
      }
      setStage({ kind: "done", videoId: draft.video.id });
    } catch (error) {
      upload.current = null;
      if (!mounted.current) {
        return;
      }
      setStage({ kind: "idle" });
      const message =
        error instanceof Error ? error.message : "Could not upload the video.";
      if (message !== UPLOAD_CANCELED) {
        Alert.alert("Upload failed", message);
      }
    }
  };

  const reset = () => {
    setPicked(null);
    setTitle("");
    setStage({ kind: "idle" });
  };

  if (!session?.user) {
    return (
      <SafeAreaView edges={["bottom"]} className="flex-1 bg-background p-4">
        <View className="rounded-xl border border-border/60 bg-surface p-5">
          <Text className="text-base font-bold text-foreground">
            Sign in to upload
          </Text>
          <Text className="mt-1 text-sm text-muted">
            Your videos live on your profile, so we need to know it's you.
          </Text>
          <Pressable
            accessibilityRole="button"
            className="mt-4 items-center rounded-lg bg-[#005c23] py-3 active:opacity-80"
            onPress={() => router.push("/sign-in")}
          >
            <Text className="text-sm font-bold text-white">Sign in</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  if (stage.kind === "done") {
    return (
      <SafeAreaView edges={["bottom"]} className="flex-1 bg-background p-4">
        <View className="items-center rounded-xl border border-border/60 bg-surface p-6">
          <View className="size-14 items-center justify-center rounded-full bg-[#005c23]">
            <Ionicons name="checkmark" size={28} color="#ffffff" />
          </View>
          <Text className="mt-4 text-lg font-bold text-foreground">
            Uploaded
          </Text>
          <Text className="mt-1 text-center text-sm text-muted">
            We're preparing your video and finding highlight rallies.
          </Text>
          <Pressable
            accessibilityRole="button"
            className="mt-5 w-full items-center rounded-lg bg-[#005c23] py-3 active:opacity-80"
            onPress={() => router.replace(`/u/studio/videos/${stage.videoId}`)}
          >
            <Text className="text-sm font-bold text-white">
              Recommended clips
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            className="mt-2 w-full items-center rounded-lg border border-border/60 py-3 active:opacity-80"
            onPress={() => router.replace(`/videos/${stage.videoId}`)}
          >
            <Text className="text-sm font-semibold text-foreground">
              Open video
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            className="mt-2 w-full items-center rounded-lg border border-border/60 py-3 active:opacity-80"
            onPress={reset}
          >
            <Text className="text-sm font-semibold text-foreground">
              Upload another
            </Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  const details = picked
    ? [formatDuration(picked.durationMs), formatFileSize(picked.size)]
        .filter(Boolean)
        .join(" · ")
    : "";

  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <ScrollView
        contentContainerStyle={{ gap: 16, padding: 16, paddingBottom: 48 }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="rounded-xl border border-border/60 bg-surface p-4">
          <View className="flex-row items-center gap-3">
            <View className="size-12 items-center justify-center rounded-full bg-[#005c23]">
              <Ionicons
                name={picked ? "film" : "cloud-upload-outline"}
                size={22}
                color="#ffffff"
              />
            </View>
            <View className="min-w-0 flex-1">
              <Text
                className="text-base font-bold text-foreground"
                numberOfLines={1}
              >
                {picked ? (picked.fileName ?? "Video ready") : "Choose your video"}
              </Text>
              <Text className="text-xs text-muted" numberOfLines={1}>
                {picked
                  ? details || "Ready to upload"
                  : "From your camera roll, or record one now"}
              </Text>
            </View>
          </View>
          <View className="mt-4 flex-row gap-2">
            <Pressable
              accessibilityRole="button"
              className="flex-1 flex-row items-center justify-center gap-2 rounded-lg border border-border/60 bg-background py-3 active:opacity-80"
              disabled={uploading}
              onPress={() => void choose("library")}
            >
              <Ionicons name="images-outline" size={18} color="#10b981" />
              <Text className="text-sm font-semibold text-foreground">
                {picked ? "Pick another" : "Camera roll"}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              className="flex-1 flex-row items-center justify-center gap-2 rounded-lg border border-border/60 bg-background py-3 active:opacity-80"
              disabled={uploading}
              onPress={() => void choose("camera")}
            >
              <Ionicons name="videocam-outline" size={18} color="#10b981" />
              <Text className="text-sm font-semibold text-foreground">
                Record
              </Text>
            </Pressable>
          </View>
        </View>

        <View className="rounded-xl border border-border/60 bg-surface p-4">
          <Text className="mb-1.5 text-xs font-semibold text-muted">
            Working title
          </Text>
          <TextInput
            accessibilityLabel="Working title"
            className="rounded-lg border border-border/60 bg-background px-3.5 py-3 text-sm text-foreground"
            editable={!uploading}
            maxLength={MAX_TITLE_LENGTH}
            onChangeText={setTitle}
            placeholder="Give people a reason to press play"
            placeholderTextColor="#888888"
            value={title}
          />
          <Text className="mt-4 mb-1.5 text-xs font-semibold text-muted">
            Who can watch
          </Text>
          <View className="flex-row gap-2">
            {VISIBILITY.map((option) => {
              const selected = option.value === visibility;
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  className={`flex-1 items-center rounded-full border py-2 ${
                    selected
                      ? "border-[#005c23] bg-[#005c23]"
                      : "border-border/60 bg-background"
                  }`}
                  disabled={uploading}
                  key={option.value}
                  onPress={() => {
                    tap();
                    setVisibility(option.value);
                  }}
                >
                  <Text
                    className={`text-xs font-semibold ${
                      selected ? "text-white" : "text-foreground"
                    }`}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {stage.kind === "uploading" ? (
          <View className="rounded-xl border border-[#005c23]/40 bg-surface p-4">
            <View className="flex-row items-center justify-between">
              <View className="flex-row items-center gap-2">
                <ActivityIndicator color="#10b981" size="small" />
                <Text className="text-sm font-semibold text-foreground">
                  Uploading…
                </Text>
              </View>
              <Text className="text-sm font-bold text-foreground">
                {Math.round(stage.progress * 100)}%
              </Text>
            </View>
            <View className="mt-3 h-2 overflow-hidden rounded-full bg-surface-secondary">
              <View
                className="h-full rounded-full bg-[#005c23]"
                style={{ width: `${Math.round(stage.progress * 100)}%` }}
              />
            </View>
            <Text className="mt-2 text-xs text-muted">
              Keep the app open until it finishes.
            </Text>
            <Pressable
              accessibilityRole="button"
              className="mt-3 items-center rounded-lg border border-border/60 py-2.5 active:opacity-80"
              onPress={() => upload.current?.cancel()}
            >
              <Text className="text-sm font-semibold text-foreground">
                Cancel
              </Text>
            </Pressable>
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !picked || !title.trim() }}
            className={`items-center rounded-lg py-3.5 ${
              picked && title.trim() ? "bg-[#005c23]" : "bg-[#005c23]/40"
            } active:opacity-80`}
            disabled={!picked || !title.trim()}
            onPress={() => void send()}
          >
            <Text className="text-sm font-bold text-white">Upload video</Text>
          </Pressable>
        )}

        <Text className="text-center text-xs text-muted">
          Trim while you pick, or clip recommended rallies right after upload.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}
