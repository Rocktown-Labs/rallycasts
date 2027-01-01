import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import React from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "@/components/safe-area-view";

import { ScreenHeader } from "@/components/header";
import { authClient } from "@/lib/auth-client";
import { useMyVideos } from "@/lib/hooks";
import { studioStatus, type StudioVideo } from "@/lib/studio";

const toneClass = {
  bad: "text-red-400",
  good: "text-emerald-400",
  wait: "text-muted",
} as const;

/** Your uploads with their status, the phone version of /u/studio. */
export default function StudioScreen() {
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const { data, error, isLoading, isRefetching, refetch } = useMyVideos(Boolean(session?.user));
  const videos = (data?.videos ?? []) as StudioVideo[];

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-background">
      <ScreenHeader showBack title="Studio" subtitle="Edit and publish your videos" />
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        refreshControl={
          <RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor="#10b981" />
        }
      >
        <Pressable
          onPress={() => router.push("/u/upload" as never)}
          className="mb-4 flex-row items-center justify-center gap-2 rounded-lg bg-[#005c23] py-3 active:opacity-90"
        >
          <Ionicons name="cloud-upload-outline" size={18} color="#ffffff" />
          <Text className="text-sm font-bold text-white">Upload video</Text>
        </Pressable>

        {!session?.user ? (
          <Text className="text-sm text-muted">Sign in to manage your videos.</Text>
        ) : isLoading ? (
          <ActivityIndicator color="#10b981" />
        ) : error && videos.length === 0 ? (
          <View className="rounded-xl border border-border/60 bg-surface p-5">
            <Text className="text-sm font-bold text-foreground">Could not load your videos</Text>
            <Text className="mt-1 text-xs text-muted">Check your connection and try again.</Text>
            <Pressable
              onPress={() => void refetch()}
              className="mt-3 items-center rounded-lg border border-border/60 py-2.5 active:opacity-80"
            >
              <Text className="text-sm font-bold text-foreground">Try again</Text>
            </Pressable>
          </View>
        ) : videos.length === 0 ? (
          <View className="rounded-xl border border-border/60 bg-surface p-5">
            <Text className="text-sm font-bold text-foreground">No videos yet</Text>
            <Text className="mt-1 text-xs text-muted">Upload a match or clip to get started.</Text>
          </View>
        ) : (
          videos.map((video) => {
            const status = studioStatus(video);
            return (
              <Pressable
                key={video.id}
                accessibilityRole="button"
                accessibilityLabel={`Edit ${video.title}`}
                onPress={() => router.push(`/u/studio/videos/${video.id}` as never)}
                className="mb-3 flex-row items-center gap-3 rounded-xl border border-border/60 bg-surface p-3 active:opacity-80"
              >
                {video.thumbnailUrl ? (
                  <Image
                    source={{ uri: video.thumbnailUrl }}
                    style={{ borderRadius: 8, height: 54, width: 96 }}
                    contentFit="cover"
                  />
                ) : (
                  <View className="h-[54px] w-24 items-center justify-center rounded-lg bg-surface-secondary">
                    <Ionicons name="film-outline" size={20} color="#10b981" />
                  </View>
                )}
                <View className="flex-1">
                  <Text className="text-sm font-bold text-foreground" numberOfLines={1}>
                    {video.title}
                  </Text>
                  <Text className={`mt-0.5 text-xs font-semibold ${toneClass[status.tone]}`}>
                    {status.label}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color="#888888" />
              </Pressable>
            );
          })
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
