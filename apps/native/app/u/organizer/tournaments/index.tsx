import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { formatCents } from "@/lib/event-wizard";
import { useMyEvents } from "@/lib/hooks/use-events";

export default function OrganizerTournamentsScreen() {
  const router = useRouter();
  const { data, error, isLoading, isRefetching, refetch } = useMyEvents();
  const events = data?.events ?? [];

  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <ScrollView
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => {
              void refetch();
            }}
            tintColor="#005c23"
          />
        }
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      >
        <View className="mb-4 flex-row items-center justify-between">
          <View>
            <Text className="text-xl font-black text-foreground">
              Your Events & Brackets
            </Text>
            <Text className="mt-0.5 text-xs text-muted">
              Manage draws, check-ins, and live court calls.
            </Text>
          </View>
          <Pressable
            onPress={() => router.push("/u/organizer/tournaments/new" as never)}
            className="flex-row items-center gap-1.5 rounded-xl bg-[#005c23] px-3.5 py-2.5 active:opacity-85"
          >
            <Ionicons name="add" size={16} color="#ffffff" />
            <Text className="text-xs font-bold text-white">New Event</Text>
          </Pressable>
        </View>

        {isLoading ? (
          <View className="items-center py-12">
            <ActivityIndicator color="#005c23" />
          </View>
        ) : error ? (
          <View className="rounded-2xl border border-border bg-surface p-5">
            <Text className="text-sm font-bold text-foreground">
              Could not load your events
            </Text>
            <Text className="mt-1 text-xs text-muted">
              {error instanceof Error ? error.message : "Try refreshing."}
            </Text>
          </View>
        ) : events.length === 0 ? (
          <View className="items-center rounded-2xl border border-border bg-surface p-6">
            <Ionicons name="trophy-outline" size={32} color="#005c23" />
            <Text className="mt-3 text-base font-bold text-foreground">
              No hosted events yet
            </Text>
            <Text className="mt-1 text-center text-xs text-muted">
              Create your first tournament, open play, or clinic in 3 quick
              steps.
            </Text>
            <Pressable
              onPress={() => router.push("/u/organizer/tournaments/new" as never)}
              className="mt-4 rounded-xl bg-[#005c23] px-4 py-2.5"
            >
              <Text className="text-xs font-bold text-white">
                Host an Event
              </Text>
            </Pressable>
          </View>
        ) : (
          <View className="gap-3">
            {events.map((item) => {
              const feeCents = item.entryFeeCents ?? 0;
              return (
                <Pressable
                  key={item.id}
                  onPress={() =>
                    router.push(`/u/organizer/tournaments/${item.id}` as never)
                  }
                  className="rounded-2xl border border-border bg-surface p-4 active:opacity-85"
                >
                  <View className="flex-row items-center justify-between gap-2">
                    <Text
                      numberOfLines={1}
                      className="flex-1 text-sm font-bold text-foreground"
                    >
                      {item.name}
                    </Text>
                    <View
                      className={`rounded-md px-2 py-0.5 ${
                        item.status === "published"
                          ? "bg-[#005c23]"
                          : "bg-surface-secondary"
                      }`}
                    >
                      <Text
                        className={`text-[10px] font-bold uppercase ${
                          item.status === "published"
                            ? "text-white"
                            : "text-muted"
                        }`}
                      >
                        {item.status}
                      </Text>
                    </View>
                  </View>

                  <Text className="mt-1.5 text-xs text-muted">
                    {new Date(item.startsAt).toLocaleDateString("en-US", {
                      day: "numeric",
                      month: "short",
                      weekday: "short",
                    })}{" "}
                    · {item.capacity ? `${item.capacity} Players` : "No limit"} ·{" "}
                    {feeCents > 0 ? formatCents(feeCents) : "Free"}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
