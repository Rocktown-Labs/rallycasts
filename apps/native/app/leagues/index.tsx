import { Stack } from "expo-router";
import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { LeagueCard } from "@/components/leagues/league-card";
import { EmptyNote, Pill } from "@/components/leagues/ops-ui";
import { useDebouncedValue, useProfile } from "@/lib/hooks";
import { usePublicLeagues } from "@/lib/hooks/use-leagues";
import { leagueOpsErrorMessage } from "@/lib/league-ops";

type FeeFilter = "all" | "free" | "paid";

export default function PublicLeaguesDirectoryScreen() {
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 300);
  const [feeFilter, setFeeFilter] = useState<FeeFilter>("all");
  const [nearMeOnly, setNearMeOnly] = useState(false);

  const { data: profileData } = useProfile();
  const rawHomeState = profileData?.profile?.homeState?.trim() ?? "";
  const homeState = rawHomeState.toLowerCase();
  const homeCity = profileData?.profile?.homeCity?.trim().toLowerCase() ?? "";

  const { data, error, isError, isLoading } = usePublicLeagues({
    ...(debouncedSearch.trim() ? { q: debouncedSearch.trim() } : {}),
    ...(nearMeOnly && rawHomeState ? { state: rawHomeState } : {}),
  });

  const filtered = useMemo(() => {
    const list = data?.leagues ?? [];
    return list.filter((item) => {
      if (feeFilter === "free" && item.entryFeeCents > 0) {
        return false;
      }
      if (feeFilter === "paid" && item.entryFeeCents <= 0) {
        return false;
      }
      if (nearMeOnly) {
        const orgState = item.organization?.state?.toLowerCase() ?? "";
        const orgCity = item.organization?.city?.toLowerCase() ?? "";
        const loc = item.locationLabel.toLowerCase();
        const matchesState = homeState.length > 0 && orgState === homeState;
        const matchesCity =
          homeCity.length > 0 &&
          (orgCity.includes(homeCity) || loc.includes(homeCity));
        if (!matchesState && !matchesCity) {
          return false;
        }
      }
      return true;
    });
  }, [data?.leagues, feeFilter, homeCity, homeState, nearMeOnly]);

  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <Stack.Screen options={{ title: "Leagues & Ladders" }} />
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        showsVerticalScrollIndicator={false}
      >
        <TextInput
          accessibilityLabel="Search leagues"
          autoCapitalize="none"
          className="mb-3 rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm text-foreground"
          onChangeText={setSearch}
          placeholder="Search parks, clubs, or leagues..."
          placeholderTextColor="#71717a"
          value={search}
        />

        <View className="mb-4 flex-row flex-wrap gap-2">
          <Pill
            active={feeFilter === "all"}
            label="All"
            onPress={() => setFeeFilter("all")}
          />
          <Pill
            active={feeFilter === "free"}
            label="Free"
            onPress={() => setFeeFilter("free")}
          />
          <Pill
            active={feeFilter === "paid"}
            label="Paid"
            onPress={() => setFeeFilter("paid")}
          />
          <Pill
            active={nearMeOnly}
            label="Near me"
            onPress={() => setNearMeOnly((v) => !v)}
          />
        </View>

        {isLoading ? (
          <View className="py-12">
            <ActivityIndicator color="#005c23" />
          </View>
        ) : isError ? (
          <EmptyNote>
            {leagueOpsErrorMessage(error, "Could not load leagues.")}
          </EmptyNote>
        ) : filtered.length === 0 ? (
          <EmptyNote>
            {nearMeOnly && !homeState && !homeCity
              ? "Set your home city or state in your profile to filter nearby leagues."
              : "No public leagues match your filters."}
          </EmptyNote>
        ) : (
          filtered.map((leagueItem) => (
            <LeagueCard key={leagueItem.id} league={leagueItem} />
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
