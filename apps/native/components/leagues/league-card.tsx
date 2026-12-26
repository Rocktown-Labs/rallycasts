import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import React from "react";
import { Platform, Pressable, Text, View } from "react-native";

import type { LeagueSummary } from "@/lib/hooks/use-leagues";
import {
  formatEntryFee,
  formatLeagueRhythm,
  leagueCapacityCopy,
  leagueFormatLabels,
  leagueStatusLabel,
} from "@/lib/league-labels";

interface LeagueCardProps {
  href?: string;
  league: LeagueSummary;
}

export function LeagueCard({ href, league }: LeagueCardProps) {
  const router = useRouter();
  const formatKey = league.sessionFormat ?? "social_rotate";
  const formatLabel = leagueFormatLabels[formatKey] ?? "League";
  const capacity = leagueCapacityCopy({
    matchupType: league.matchupType,
    sessionFormat: league.sessionFormat,
  });
  const rhythm = formatLeagueRhythm(league.dayOfWeek, league.startTime);
  const feeLabel = formatEntryFee(league.entryFeeCents);

  const handlePress = () => {
    if (Platform.OS === "ios") {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    router.push((href ?? `/leagues/${league.id}`) as never);
  };

  return (
    <Pressable
      onPress={handlePress}
      className="mb-3 rounded-2xl border border-border/60 bg-surface p-4 active:opacity-90"
    >
      <View className="flex-row items-center justify-between gap-2">
        <View className="flex-row flex-wrap items-center gap-1.5">
          {league.organization?.isOfficial ? (
            <View className="rounded-md bg-[#005c23] px-2 py-0.5">
              <Text className="text-[10px] font-bold text-white">Official</Text>
            </View>
          ) : null}
          <View className="rounded-md bg-[#005c23] px-2 py-0.5">
            <Text className="text-[10px] font-bold text-white">
              {formatLabel}
            </Text>
          </View>
          <View className="rounded-md border border-border bg-background px-2 py-0.5">
            <Text className="text-[10px] font-semibold text-foreground">
              {leagueStatusLabel(league.status)}
            </Text>
          </View>
        </View>

        <Text className="text-xs font-bold text-foreground">{feeLabel}</Text>
      </View>

      <Text numberOfLines={2} className="mt-2.5 text-base font-bold text-foreground">
        {league.name}
      </Text>

      {league.organization ? (
        <Text numberOfLines={1} className="mt-0.5 text-xs text-muted">
          Hosted by {league.organization.name}
        </Text>
      ) : null}

      <View className="mt-3 gap-1.5">
        {rhythm ? (
          <View className="flex-row items-center gap-1.5">
            <Ionicons name="calendar-outline" size={13} color="#10b981" />
            <Text className="text-xs font-medium text-foreground">{rhythm}</Text>
          </View>
        ) : null}
        <View className="flex-row items-center gap-1.5">
          <Ionicons name="location-outline" size={13} className="text-muted" />
          <Text numberOfLines={1} className="text-xs text-muted">
            {league.locationLabel}
          </Text>
        </View>
      </View>

      <View className="mt-3 flex-row items-center justify-between border-t border-border/40 pt-2.5">
        <View className="flex-row items-center gap-1.5">
          <Ionicons name="people-outline" size={13} className="text-muted" />
          <Text className="text-xs text-muted">
            {league.currentUnits}/{league.maxUnits} {capacity.plural}
          </Text>
        </View>

        <View className="rounded-lg bg-[#005c23] px-3 py-1.5">
          <Text className="text-xs font-bold text-white">View</Text>
        </View>
      </View>
    </Pressable>
  );
}
