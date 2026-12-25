import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { LeagueCard } from "@/components/leagues/league-card";
import { useMyLeagues } from "@/lib/hooks/use-leagues";

type ListTab = "active" | "all" | "completed" | "ladders";

const TABS: Array<{ id: ListTab; label: string }> = [
  { id: "active", label: "Active & Open" },
  { id: "ladders", label: "Ladders" },
  { id: "completed", label: "Completed" },
  { id: "all", label: "All" },
];

export default function OrganizerLeaguesListScreen() {
  const router = useRouter();
  const { data, error, isLoading } = useMyLeagues();
  const [activeTab, setActiveTab] = useState<ListTab>("active");

  const leagues = data?.leagues ?? [];

  const filteredLeagues = useMemo(
    () =>
      leagues.filter((item) => {
        if (activeTab === "ladders") {
          return item.containerType === "ladder";
        }
        if (activeTab === "completed") {
          return item.status === "completed" || item.status === "cancelled";
        }
        if (activeTab === "active") {
          return item.status !== "completed" && item.status !== "cancelled";
        }
        return true;
      }),
    [activeTab, leagues]
  );

  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      >
        <View className="mb-4 flex-row items-center justify-between">
          <View>
            <Text className="text-xl font-black text-foreground">
              Leagues & Ladders
            </Text>
            <Text className="text-xs text-muted">
              Club-owned seasons and weekly ladders
            </Text>
          </View>
          <Pressable
            onPress={() => router.push("/u/organizer/leagues/new" as never)}
            className="flex-row items-center gap-1.5 rounded-xl bg-[#005c23] px-3.5 py-2.5 active:opacity-90"
          >
            <Ionicons name="add" size={16} color="#ffffff" />
            <Text className="text-xs font-bold text-white">New League</Text>
          </Pressable>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          className="mb-4"
        >
          <View className="flex-row gap-2">
            {TABS.map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <Pressable
                  key={tab.id}
                  onPress={() => setActiveTab(tab.id)}
                  className={`rounded-full px-3.5 py-1.5 ${
                    selected
                      ? "bg-[#005c23]"
                      : "border border-border bg-surface"
                  }`}
                >
                  <Text
                    className={`text-xs font-semibold ${
                      selected ? "text-white" : "text-foreground"
                    }`}
                  >
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>

        {isLoading ? (
          <View className="items-center py-14">
            <ActivityIndicator color="#005c23" />
          </View>
        ) : error ? (
          <View className="rounded-2xl border border-red-500/40 bg-red-500/10 p-4">
            <Text className="text-xs font-semibold text-red-400">
              {error instanceof Error
                ? error.message
                : "Could not load your leagues."}
            </Text>
          </View>
        ) : filteredLeagues.length === 0 ? (
          <View className="items-center rounded-2xl border border-border bg-surface p-6">
            <Ionicons name="trophy-outline" size={32} className="text-muted" />
            <Text className="mt-3 text-sm font-bold text-foreground">
              No leagues in this view yet
            </Text>
            <Text className="mt-1 text-center text-xs text-muted">
              Create a seasonal league or continuous ladder for your club.
            </Text>
            <Pressable
              onPress={() => router.push("/u/organizer/leagues/new" as never)}
              className="mt-4 rounded-xl bg-[#005c23] px-4 py-2.5"
            >
              <Text className="text-xs font-bold text-white">
                Create League
              </Text>
            </Pressable>
          </View>
        ) : (
          filteredLeagues.map((leagueItem) => (
            <LeagueCard
              key={leagueItem.id}
              href={`/u/organizer/leagues/${leagueItem.id}`}
              league={leagueItem}
            />
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
