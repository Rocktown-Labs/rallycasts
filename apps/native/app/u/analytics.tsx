import { useRouter } from "expo-router";
import React from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ScreenHeader } from "@/components/header";
import { authClient } from "@/lib/auth-client";
import { formatWatchTime, useCreatorAnalytics } from "@/lib/hooks";

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-1 rounded-xl border border-border/60 bg-surface p-3">
      <Text className="text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</Text>
      <Text className="mt-1 text-lg font-bold text-foreground">{value}</Text>
    </View>
  );
}

/** Creator analytics, the phone version of /u/profile/analytics. */
export default function CreatorAnalyticsScreen() {
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const { data, error, isLoading, isRefetching, refetch } = useCreatorAnalytics(
    Boolean(session?.user)
  );
  const days = data?.viewsByDay ?? [];
  const maxViews = Math.max(1, ...days.map((day) => day.views));
  const monthViews = days.reduce((sum, day) => sum + day.views, 0);

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-background">
      <ScreenHeader showBack title="Analytics" subtitle="How your videos are doing" />
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        refreshControl={
          <RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor="#10b981" />
        }
      >
        {!session?.user ? (
          <Text className="text-sm text-muted">Sign in to see your analytics.</Text>
        ) : isLoading ? (
          <ActivityIndicator color="#10b981" />
        ) : error || !data ? (
          <Text className="text-sm text-muted">Could not load analytics. Pull to retry.</Text>
        ) : (
          <>
            <View className="mb-2 flex-row gap-2">
              <Stat label="Views" value={data.totals.totalViews.toLocaleString()} />
              <Stat label="Watch time" value={formatWatchTime(data.totals.watchTimeSeconds)} />
            </View>
            <View className="mb-5 flex-row gap-2">
              <Stat label="Followers" value={data.followers.toLocaleString()} />
              <Stat label="Videos" value={data.totals.totalVideos.toLocaleString()} />
            </View>

            <View className="mb-5 rounded-xl border border-border/60 bg-surface p-4">
              <View className="flex-row items-end justify-between">
                <Text className="text-sm font-bold text-foreground">Last 30 days</Text>
                <Text className="text-xs text-muted">{monthViews.toLocaleString()} views</Text>
              </View>
              {monthViews > 0 ? (
                <View
                  accessibilityLabel="Daily video views for the last 30 days"
                  className="mt-4 h-32 flex-row items-end gap-0.5"
                >
                  {days.map((day) => (
                    <View
                      key={day.date}
                      className="flex-1 rounded-t-sm bg-[#005c23]"
                      style={{ height: `${Math.max(4, (day.views / maxViews) * 100)}%` }}
                    />
                  ))}
                </View>
              ) : (
                <Text className="mt-3 text-xs text-muted">
                  Views show up here as people watch your videos.
                </Text>
              )}
            </View>

            <Text className="mb-2 text-sm font-bold text-foreground">Top videos</Text>
            {data.topVideos.length === 0 ? (
              <Text className="text-xs text-muted">Publish a video to start tracking views.</Text>
            ) : (
              data.topVideos.slice(0, 10).map((video, index) => (
                <Pressable
                  key={video.id}
                  onPress={() => router.push(`/u/studio/videos/${video.id}` as never)}
                  className="mb-2 flex-row items-center gap-3 rounded-xl border border-border/60 bg-surface p-3 active:opacity-80"
                >
                  <Text className="w-5 text-sm font-bold text-muted">{index + 1}</Text>
                  <Text className="flex-1 text-sm font-semibold text-foreground" numberOfLines={1}>
                    {video.title}
                  </Text>
                  <Text className="text-xs text-muted">{video.viewCount.toLocaleString()} views</Text>
                </Pressable>
              ))
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
