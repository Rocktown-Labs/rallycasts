import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import React from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "@/components/safe-area-view";

import { EventCard, VideoCard } from "@/components/cards";
import { authClient } from "@/lib/auth-client";
import { useEvents, useMyVideos, usePlayerStats, useProfile } from "@/lib/hooks";

export default function PlayerDashboardScreen() {
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const { data: profileData } = useProfile();

  const profile = profileData?.profile;
  const userName = session?.user?.name || profile?.name || "Player";
  const userInitial = userName.charAt(0).toUpperCase();
  const homeLine = [
    profile?.homeCourtName,
    [profile?.homeCity, profile?.homeState].filter(Boolean).join(", "),
  ]
    .filter(Boolean)
    .join(" • ");
  const { data: stats } = usePlayerStats(profile?.username);
  const { data: myVideosData } = useMyVideos(Boolean(session?.user));
  const { data: eventsData } = useEvents();
  const myVideos = myVideosData?.videos ?? [];
  const upcomingEvents = (eventsData?.events ?? [])
    .filter((event) => new Date(event.startsAt).getTime() >= Date.now())
    .slice(0, 2);
  const decided = (stats?.wins ?? 0) + (stats?.losses ?? 0);
  const winRate = decided > 0 ? `${Math.round(((stats?.wins ?? 0) / decided) * 100)}%` : "—";

  const quickActionPress = (path: string) => {
    if (Platform.OS === "ios") {
      Haptics.selectionAsync();
    }
    router.push(path as never);
  };

  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      >
        {/* Player Header */}
        <View className="mb-5 rounded-3xl border border-border/60 bg-surface p-5 shadow-xs">
          <View className="flex-row items-center gap-4">
            <View className="size-16 items-center justify-center rounded-full bg-[#005c23]">
              <Text className="text-2xl font-black text-emerald-400">
                {userInitial}
              </Text>
            </View>

            <View className="flex-1">
              <View className="flex-row items-center gap-2">
                <Text className="text-xl font-bold text-foreground">
                  {userName}
                </Text>
                {profile?.skillLevel ? (
                  <View className="rounded-md border border-[#005c23]/30 bg-[#005c23]/15 px-2 py-0.5">
                    <Text className="text-[10px] font-bold text-[#005c23] dark:text-emerald-400">
                      {profile.skillLevel}
                    </Text>
                  </View>
                ) : null}
              </View>

              <Text className="text-xs text-muted">
                {homeLine || "Add your home court in Settings"}
              </Text>
            </View>
          </View>
        </View>

        {/* Player Stats Grid */}
        <View className="mb-6 flex-row gap-2.5">
          <View className="flex-1 rounded-2xl border border-border/50 bg-surface p-3.5">
            <Text className="text-xs text-muted">Played</Text>
            <Text className="mt-1 text-2xl font-black text-foreground">{stats?.matchCount ?? 0}</Text>
            <Text className="mt-0.5 text-[10px] font-medium text-emerald-400">matches</Text>
          </View>

          <View className="flex-1 rounded-2xl border border-border/50 bg-surface p-3.5">
            <Text className="text-xs text-muted">Win Rate</Text>
            <Text className="mt-1 text-2xl font-black text-[#005c23] dark:text-emerald-400">{winRate}</Text>
            <Text className="mt-0.5 text-[10px] font-medium text-muted">{stats?.wins ?? 0}-{stats?.losses ?? 0}</Text>
          </View>

          <View className="flex-1 rounded-2xl border border-border/50 bg-surface p-3.5">
            <Text className="text-xs text-muted">Videos</Text>
            <Text className="mt-1 text-2xl font-black text-foreground">{myVideos.length}</Text>
            <Text className="mt-0.5 text-[10px] font-medium text-muted">uploaded</Text>
          </View>
        </View>

        {/* Quick Actions */}
        <Text className="mb-2.5 text-xs font-bold uppercase tracking-wider text-muted">
          Quick Actions
        </Text>

        <View className="mb-6 flex-row flex-wrap gap-2.5">
          <Pressable
            onPress={() => quickActionPress("/u/matches")}
            className="flex-1 min-w-[140px] flex-row items-center gap-2.5 rounded-2xl border border-[#005c23]/40 bg-[#005c23]/15 p-3.5 active:opacity-80"
          >
            <Ionicons name="tennisball-outline" size={20} color="#10b981" />
            <View>
              <Text className="text-xs font-bold text-foreground">My Matches</Text>
              <Text className="text-[10px] text-muted">League schedule & scores</Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => quickActionPress("/u/live")}
            className="flex-1 min-w-[140px] flex-row items-center gap-2.5 rounded-2xl border border-[#005c23]/40 bg-[#005c23]/15 p-3.5 active:opacity-80"
          >
            <Ionicons name="radio-outline" size={20} color="#10b981" />
            <View>
              <Text className="text-xs font-bold text-foreground">Go Live</Text>
              <Text className="text-[10px] text-muted">Stream from your phone</Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => quickActionPress("/u/upload")}
            className="flex-1 min-w-[140px] flex-row items-center gap-2.5 rounded-2xl border border-[#005c23]/40 bg-[#005c23]/15 p-3.5 active:opacity-80"
          >
            <Ionicons name="cloud-upload-outline" size={20} color="#10b981" />
            <View>
              <Text className="text-xs font-bold text-foreground">Upload Video</Text>
              <Text className="text-[10px] text-muted">Share a match or clip</Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => quickActionPress("/u/casts/new")}
            className="flex-1 min-w-[140px] flex-row items-center gap-2.5 rounded-2xl border border-[#005c23]/40 bg-[#005c23]/15 p-3.5 active:opacity-80"
          >
            <Ionicons name="videocam" size={20} color="#10b981" />
            <View>
              <Text className="text-xs font-bold text-foreground">Get Recorded</Text>
              <Text className="text-[10px] text-muted">Record next match</Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => quickActionPress("/trending")}
            className="flex-1 min-w-[140px] flex-row items-center gap-2.5 rounded-2xl border border-border/60 bg-surface p-3.5 active:opacity-80"
          >
            <Ionicons name="location-outline" size={20} color="#10b981" />
            <View>
              <Text className="text-xs font-bold text-foreground">Find Courts</Text>
              <Text className="text-[10px] text-muted">Check park heat</Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => quickActionPress("/events")}
            className="flex-1 min-w-[140px] flex-row items-center gap-2.5 rounded-2xl border border-border/60 bg-surface p-3.5 active:opacity-80"
          >
            <Ionicons name="trophy-outline" size={20} color="#10b981" />
            <View>
              <Text className="text-xs font-bold text-foreground">Tournaments</Text>
              <Text className="text-[10px] text-muted">View upcoming</Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => quickActionPress("/players")}
            className="flex-1 min-w-[140px] flex-row items-center gap-2.5 rounded-2xl border border-border/60 bg-surface p-3.5 active:opacity-80"
          >
            <Ionicons name="people-outline" size={20} color="#10b981" />
            <View>
              <Text className="text-xs font-bold text-foreground">Find Players</Text>
              <Text className="text-[10px] text-muted">Challenge local</Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => quickActionPress("/u/challenges")}
            className="flex-1 min-w-[140px] flex-row items-center gap-2.5 rounded-2xl border border-border/60 bg-surface p-3.5 active:opacity-80"
          >
            <Ionicons name="flash-outline" size={20} color="#10b981" />
            <View>
              <Text className="text-xs font-bold text-foreground">Challenges</Text>
              <Text className="text-[10px] text-muted">Accept & report</Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => quickActionPress("/u/casts")}
            className="flex-1 min-w-[140px] flex-row items-center gap-2.5 rounded-2xl border border-border/60 bg-surface p-3.5 active:opacity-80"
          >
            <Ionicons name="receipt-outline" size={20} color="#10b981" />
            <View>
              <Text className="text-xs font-bold text-foreground">Casting Requests</Text>
              <Text className="text-[10px] text-muted">Pay & track</Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => quickActionPress("/u/studio")}
            className="flex-1 min-w-[140px] flex-row items-center gap-2.5 rounded-2xl border border-border/60 bg-surface p-3.5 active:opacity-80"
          >
            <Ionicons name="film-outline" size={20} color="#10b981" />
            <View>
              <Text className="text-xs font-bold text-foreground">Video Studio</Text>
              <Text className="text-[10px] text-muted">Edit & publish</Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => quickActionPress("/u/analytics")}
            className="flex-1 min-w-[140px] flex-row items-center gap-2.5 rounded-2xl border border-border/60 bg-surface p-3.5 active:opacity-80"
          >
            <Ionicons name="stats-chart-outline" size={20} color="#10b981" />
            <View>
              <Text className="text-xs font-bold text-foreground">Analytics</Text>
              <Text className="text-[10px] text-muted">Views & followers</Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => quickActionPress("/u/caster")}
            className="flex-1 min-w-[140px] flex-row items-center gap-2.5 rounded-2xl border border-border/60 bg-surface p-3.5 active:opacity-80"
          >
            <Ionicons name="cash-outline" size={20} color="#10b981" />
            <View>
              <Text className="text-xs font-bold text-foreground">Caster Hub</Text>
              <Text className="text-[10px] text-muted">Offers & earnings</Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => quickActionPress("/u/settings")}
            className="flex-1 min-w-[140px] flex-row items-center gap-2.5 rounded-2xl border border-border/60 bg-surface p-3.5 active:opacity-80"
          >
            <Ionicons name="settings-outline" size={20} color="#10b981" />
            <View>
              <Text className="text-xs font-bold text-foreground">Settings</Text>
              <Text className="text-[10px] text-muted">Profile & home court</Text>
            </View>
          </Pressable>
        </View>

        {/* Registered Events */}
        <View className="mb-6">
          <View className="mb-3 flex-row items-center justify-between">
            <Text className="text-base font-bold text-foreground">
              Upcoming Tournaments
            </Text>
            <Pressable onPress={() => router.push("/events")}>
              <Text className="text-xs font-semibold text-[#005c23] dark:text-emerald-400">
                Browse All
              </Text>
            </Pressable>
          </View>

          {upcomingEvents.length > 0 ? (
            upcomingEvents.map((event) => (
              <EventCard key={event.id} event={event} />
            ))
          ) : (
            <View className="rounded-xl border border-border/60 bg-surface p-4">
              <Text className="text-sm text-muted">No upcoming tournaments yet.</Text>
            </View>
          )}
        </View>

        {/* Your Recorded Matches & Clips */}
        <View className="mb-6">
          <View className="mb-3 flex-row items-center justify-between">
            <Text className="text-base font-bold text-foreground">
              Your Videos
            </Text>
            <Pressable onPress={() => router.push("/u/studio" as never)}>
              <Text className="text-xs font-semibold text-[#005c23] dark:text-emerald-400">
                Manage
              </Text>
            </Pressable>
          </View>

          {myVideos.length > 0 ? (
            myVideos.slice(0, 4).map((video) => (
              <VideoCard key={video.id} video={video} />
            ))
          ) : (
            <Pressable
              onPress={() => quickActionPress("/u/upload")}
              className="flex-row items-center gap-3 rounded-xl border border-border/60 bg-surface p-4 active:opacity-80"
            >
              <Ionicons name="cloud-upload-outline" size={18} color="#10b981" />
              <Text className="flex-1 text-sm text-muted">
                No videos yet. Upload your first match.
              </Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
