import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import React from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { readApiJson } from "@/lib/api";
import { apiClient, fetchWithSessionCookies } from "@/lib/api-client";

interface OrgPayoutItem {
  organization: {
    id: string;
    name: string;
    slug: string;
    stripeOnboardingStatus?: string | null;
  };
  role: "admin" | "editor" | "owner";
}

export default function OrganizerPaymentsScreen() {
  const router = useRouter();
  const { data: stripeStatus } = useQuery({
    queryFn: () =>
      readApiJson<{ configured: boolean; payments: string }>(
        apiClient.api.v1.stripe.status.$get()
      ),
    queryKey: ["stripe", "status"],
  });

  const {
    data: orgsData,
    isLoading,
    refetch,
  } = useQuery({
    queryFn: () =>
      readApiJson<{ organizations: OrgPayoutItem[] }>(
        apiClient.api.v1.organizations.me.$get()
      ),
    queryKey: ["organizations", "me", "payouts"],
  });

  const startOnboarding = useMutation({
    mutationFn: (organizationId: string) => {
      const url = apiClient.api.v1.stripe.connect[":organizationId"].onboarding.$url({
        param: { organizationId },
      });
      return readApiJson<{ url: string }>(
        fetchWithSessionCookies(url.toString(), {
          headers: { "Content-Type": "application/json" },
          method: "POST",
        })
      );
    },
  });

  const handleConnect = async (organizationId: string) => {
    try {
      const res = await startOnboarding.mutateAsync(organizationId);
      await WebBrowser.openBrowserAsync(res.url);
      await refetch();
    } catch (err) {
      Alert.alert(
        "Stripe onboarding unavailable",
        err instanceof Error ? err.message : "Try again in a moment."
      );
    }
  };

  const organizations = orgsData?.organizations ?? [];

  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      >
        <View className="mb-5 rounded-2xl border border-border bg-surface p-4">
          <View className="flex-row items-center gap-2">
            <Ionicons name="card-outline" size={20} color="#005c23" />
            <Text className="text-base font-black text-foreground">
              Stripe Connect Payouts
            </Text>
          </View>
          <Text className="mt-1.5 text-xs leading-relaxed text-muted">
            Entry fees settle directly to your club's connected Stripe Express
            account (10% RallyCasts platform fee).
          </Text>
          {stripeStatus && !stripeStatus.configured ? (
            <Text className="mt-2 text-xs font-semibold text-red-400">
              Stripe is not configured in this environment.
            </Text>
          ) : null}
        </View>

        {isLoading ? (
          <View className="items-center py-10">
            <ActivityIndicator color="#005c23" />
          </View>
        ) : organizations.length === 0 ? (
          <View className="items-center rounded-2xl border border-border bg-surface p-6">
            <Text className="text-sm font-bold text-foreground">
              No clubs found
            </Text>
            <Text className="mt-1 text-center text-xs text-muted">
              Create a club first to connect Stripe payouts.
            </Text>
            <Pressable
              onPress={() => router.push("/u/organizer/organizations" as never)}
              className="mt-4 rounded-xl bg-[#005c23] px-4 py-2.5"
            >
              <Text className="text-xs font-bold text-white">
                Manage Organizations
              </Text>
            </Pressable>
          </View>
        ) : (
          <View className="gap-3">
            {organizations.map(({ organization, role }) => {
              const status = organization.stripeOnboardingStatus ?? "not_started";
              const isComplete = status === "complete";
              return (
                <View
                  key={organization.id}
                  className="rounded-2xl border border-border bg-surface p-4"
                >
                  <View className="flex-row items-center justify-between">
                    <Text className="text-sm font-bold text-foreground">
                      {organization.name}
                    </Text>
                    <View
                      className={`rounded-md px-2 py-0.5 ${
                        isComplete ? "bg-[#005c23]" : "bg-surface-secondary"
                      }`}
                    >
                      <Text
                        className={`text-[10px] font-bold uppercase ${
                          isComplete ? "text-white" : "text-muted"
                        }`}
                      >
                        {status.replaceAll("_", " ")}
                      </Text>
                    </View>
                  </View>

                  <Text className="mt-1 text-xs text-muted">
                    Role: {role}
                  </Text>

                  {role === "owner" ? (
                    <Pressable
                      onPress={() => {
                        void handleConnect(organization.id);
                      }}
                      disabled={startOnboarding.isPending}
                      className="mt-3 items-center rounded-xl bg-[#005c23] py-2.5 disabled:opacity-50"
                    >
                      <Text className="text-xs font-bold text-white">
                        {isComplete
                          ? "Manage Stripe Account"
                          : status === "pending"
                            ? "Continue Stripe Onboarding"
                            : "Connect Stripe Payouts"}
                      </Text>
                    </Pressable>
                  ) : (
                    <Text className="mt-2 text-[11px] text-muted">
                      Only club owners can manage Stripe payout onboarding.
                    </Text>
                  )}
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
